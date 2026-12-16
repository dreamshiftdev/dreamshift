// Removing a second Codex or Antigravity account leaves its folder and saved settings behind. A new account must
// never get that removed account's id, folder or metadata again (#3886).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-provider-account-'));
  const home = path.join(root, 'home');
  const data = path.join(root, 'data');
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  const codex = path.join(home, '.local', 'bin', 'codex');
  fs.writeFileSync(
    codex,
    `#!/bin/sh
case "$*" in
  *"login status")
    if [ -f "$CODEX_HOME/auth.json" ]; then echo "Logged in using ChatGPT"; exit 0; fi
    echo "Not logged in"; exit 1;;
  *app-server*) exit 1;;
esac
exit 1
`,
    { mode: 0o755 },
  );
  return { root, home, data };
}

function invoke(ws: ReturnType<typeof workspace>, code: string, extraEnv: Record<string, string> = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TASKDESK_|CLAUDE_CODE_|ANTHROPIC_|OPENAI_API_KEY$)/.test(k)));
  return spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], {
    cwd: here,
    env: {
      ...clean,
      HOME: ws.home,
      TASKDESK_DATA: ws.data,
      TASKDESK_KIT_SECRETS: 'file',
      TASKDESK_KIT_HOME: path.join(ws.root, 'kit'),
      TASKDESK_ACCOUNT_USAGE: 'off',
      TASKDESK_MODE: 'server',
      ...extraEnv,
    } as NodeJS.ProcessEnv,
    encoding: 'utf8',
    timeout: 60_000,
  });
}

function run(ws: ReturnType<typeof workspace>, code: string, extraEnv: Record<string, string> = {}): Record<string, unknown> {
  const r = invoke(ws, code, extraEnv);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop()!) as Record<string, unknown>;
}

const hideBundledCodex = `
{
  const fs = (await import('node:fs')).default;
  const realReaddirSync = fs.readdirSync;
  fs.readdirSync = ((p, ...a) => {
    if (String(p).endsWith('/node_modules/.pnpm')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return realReaddirSync(p, ...a);
  });
}
`;

test('a removed Codex account is not reused, and its settings and folder do not reach the next one', () => {
  const ws = workspace();
  try {
    const out = run(
      ws,
      `${hideBundledCodex}
const fs = (await import('node:fs')).default;
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const p = await import('./providers.ts');
const s = await import('./settings.ts');
const first = p.addProvider({ kind: 'codex' });
const second = p.addProvider({ kind: 'codex' });
const folder = path.join(os.homedir(), '.codex-accounts', second.id);
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, 'auth.json'), '{}');
s.saveSettings({
  providerCaps: { [second.id]: { fiveHour: 50 } },
  providerEmails: { [second.id]: 'removed@example.com' },
  providerAccountOrder: { codex: [second.id, first.id] },
  use: { provider: second.id, model: 'gpt' },
  fallback: { by: 'order', order: [second.id, first.id], modes: { [second.id]: 'auto' } },
  favorites: [{ provider: second.id, model: 'gpt' }, { provider: 'codex', model: 'gpt' }],
});
p.noteAccountEmail(null, second.id, 'removed@example.com');
p.resetCodexBin();
const old = await p.providerStatus(p.getProvider(second.id), null);
p.removeProvider(second.id);
const settings = s.getSettings(null);
p.resetCodexBin();
const third = p.addProvider({ kind: 'codex' });
const fresh = await p.providerStatus(p.getProvider(third.id), null);
const gy1 = p.addProvider({ kind: 'antigravity' });
const gy2 = p.addProvider({ kind: 'antigravity' });
p.removeProvider(gy2.id);
console.log(JSON.stringify({
  ids: [first.id, second.id, third.id, gy1.id, gy2.id],
  oldReady: old.ready,
  newReady: fresh.ready,
  oldFolderStillThere: fs.existsSync(path.join(folder, 'auth.json')),
  newAuthExists: fs.existsSync(path.join(os.homedir(), '.codex-accounts', third.id, 'auth.json')),
  caps: settings.providerCaps ?? {},
  emails: settings.providerEmails ?? {},
  order: settings.providerAccountOrder,
  use: settings.use,
  fallback: settings.fallback,
  favorites: settings.favorites,
  seenEmail: p.accountEmailOf(null, second.id) ?? null,
}));
`,
    );
    assert.deepEqual(out.ids, ['codex', 'codex-2', 'codex-3', 'antigravity', 'antigravity-2']);
    assert.equal(out.oldReady, true, 'the removed account was signed in');
    assert.equal(out.newReady, false, 'the new account starts signed out');
    assert.equal(out.oldFolderStillThere, true, 'removal does not delete the old account folder');
    assert.equal(out.newAuthExists, false);
    assert.deepEqual(out.caps, {});
    assert.deepEqual(out.emails, {});
    assert.deepEqual(out.order, { codex: ['codex'] });
    assert.equal(out.use, null);
    assert.deepEqual(out.fallback, { by: 'order', order: ['codex'], modes: {} });
    assert.deepEqual(out.favorites, [{ provider: 'codex', model: 'gpt' }]);
    assert.equal(out.seenEmail, null);

    // The retired ids are kept across a restart too.
    const again = run(
      ws,
      `const p = await import('./providers.ts');
console.log(JSON.stringify({ id: p.addProvider({ kind: 'antigravity' }).id }));
`,
    );
    assert.equal(again.id, 'antigravity-3');
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('a Codex folder left by a removal before this fix is skipped and its id stays retired', () => {
  const ws = workspace();
  const folder = path.join(ws.home, '.codex-accounts', 'codex-2');
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'auth.json'), '{}');
    const out = run(
      ws,
      `const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const p = await import('./providers.ts');
const first = p.addProvider({ kind: 'codex' });
const second = p.addProvider({ kind: 'codex' });
const used = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'provider-account-ids.json'), 'utf8'));
console.log(JSON.stringify({ ids: [first.id, second.id], used }));
`,
    );
    assert.deepEqual(out.ids, ['codex', 'codex-3']);
    assert.ok((out.used as string[]).includes('codex-2'));
    assert.ok((out.used as string[]).includes('codex-3'));

    // Removing the old folder later does not make its id reusable.
    fs.rmSync(folder, { recursive: true, force: true });
    const again = run(
      ws,
      `const p = await import('./providers.ts');
console.log(JSON.stringify({ id: p.addProvider({ kind: 'codex' }).id }));
`,
    );
    assert.equal(again.id, 'codex-4');
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('a shared server skips old per-person Codex and Antigravity folders too', () => {
  const ws = workspace();
  try {
    const homes = path.join(ws.root, 'homes');
    const accounts = path.join(ws.root, 'accounts');
    fs.mkdirSync(path.join(homes, 'td-ann', '.codex-accounts', 'codex-2'), { recursive: true });
    fs.writeFileSync(path.join(homes, 'td-ann', '.codex-accounts', 'codex-2', 'auth.json'), '{}');
    fs.mkdirSync(path.join(accounts, 'td-ann', 'antigravity-2'), { recursive: true });
    fs.writeFileSync(
      path.join(ws.data, 'people.json'),
      JSON.stringify({
        people: [
          {
            id: 'ann',
            name: 'Ann',
            logins: ['ann@example.com'],
            linuxUser: 'td-ann',
            admin: true,
            git: { name: 'Ann', email: 'ann@example.com' },
            gateway: { port: 7391 },
            accountOrder: [],
            allowAgentWake: 'notify',
          },
        ],
      }),
    );
    const out = run(
      ws,
      `const p = await import('./providers.ts');
const codex = [p.addProvider({ kind: 'codex' }).id, p.addProvider({ kind: 'codex' }).id];
const gy = [p.addProvider({ kind: 'antigravity' }).id, p.addProvider({ kind: 'antigravity' }).id];
console.log(JSON.stringify({ codex, antigravity: gy }));
`,
      { TASKDESK_PEOPLE_HOME: homes, TASKDESK_ACCOUNTS_DIR: accounts },
    );
    assert.deepEqual(out.codex, ['codex', 'codex-3']);
    assert.deepEqual(out.antigravity, ['antigravity', 'antigravity-3']);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('corrupt provider-account-ids files are kept aside and numbered ids are salvaged', () => {
  const cases = [
    { text: 'not json', ids: ['codex', 'codex-2'], used: ['codex-2'] },
    { text: '["codex-2"', ids: ['codex', 'codex-3'], used: ['codex-2', 'codex-3'] },
    { text: '[{"id":"codex-2"}]', ids: ['codex', 'codex-3'], used: ['codex-2', 'codex-3'] },
  ];
  for (const c of cases) {
    const ws = workspace();
    try {
      fs.writeFileSync(path.join(ws.data, 'provider-account-ids.json'), c.text);
      const out = run(
        ws,
        `const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const p = await import('./providers.ts');
const first = p.addProvider({ kind: 'codex' });
const second = p.addProvider({ kind: 'codex' });
const broken = fs.readdirSync(process.env.TASKDESK_DATA).filter((f) => f.startsWith('provider-account-ids.json.broken-'));
const used = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'provider-account-ids.json'), 'utf8'));
console.log(JSON.stringify({ ids: [first.id, second.id], broken: broken.length, used }));
`,
      );
      assert.deepEqual(out.ids, c.ids, c.text);
      assert.equal(out.broken, 1, c.text);
      assert.deepEqual(out.used, c.used, c.text);
    } finally {
      fs.rmSync(ws.root, { recursive: true, force: true });
    }
  }
});

test('a failed salvage write restores the broken provider-account-ids file', () => {
  const ws = workspace();
  const file = path.join(ws.data, 'provider-account-ids.json');
  try {
    fs.mkdirSync(`${file}.tmp`);
    fs.writeFileSync(file, '["codex-2"');
    const r = invoke(
      ws,
      `const p = await import('./providers.ts');
console.log(JSON.stringify({ id: p.addProvider({ kind: 'codex' }).id }));
`,
    );
    assert.notEqual(r.status, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), '["codex-2"');
    assert.equal(fs.readdirSync(ws.data).filter((f) => f.startsWith('provider-account-ids.json.broken-')).length, 0);
    assert.equal(fs.existsSync(path.join(ws.data, 'providers.json')), false);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('an unreadable provider-account-ids path fails closed instead of being reset', () => {
  const ws = workspace();
  const file = path.join(ws.data, 'provider-account-ids.json');
  try {
    fs.mkdirSync(file);
    const r = invoke(
      ws,
      `const p = await import('./providers.ts');
console.log(JSON.stringify({ id: p.addProvider({ kind: 'codex' }).id }));
`,
    );
    assert.notEqual(r.status, 0);
    assert.match(String(r.stderr), /Could not read provider-account-ids\.json/);
    assert.equal(fs.existsSync(file), true);
    assert.equal(fs.existsSync(path.join(ws.data, 'providers.json')), false);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

// Guards against addProvider reading provider-account-grants.json while cleaning legacy settings.
test('addProvider works with a malformed provider-account-grants file', () => {
  const ws = workspace();
  try {
    fs.writeFileSync(path.join(ws.data, 'provider-account-grants.json'), '{broken');
    const out = run(
      ws,
      `const p = await import('./providers.ts');
const first = p.addProvider({ kind: 'codex' });
const second = p.addProvider({ kind: 'codex' });
console.log(JSON.stringify({ ids: [first.id, second.id] }));
`,
    );
    assert.deepEqual(out.ids, ['codex', 'codex-2']);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('legacy settings metadata retires a numbered account id and cleans its stale settings', () => {
  const ws = workspace();
  try {
    const out = run(
      ws,
      `const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const p = await import('./providers.ts');
const s = await import('./settings.ts');
const first = p.addProvider({ kind: 'codex' });
s.saveSettings({
  providerCaps: { 'codex-2': { fiveHour: 50 } },
  providerEmails: { 'codex-2': 'old@example.com' },
  providerAccountOrder: { codex: ['codex-2'], 'codex-2': ['codex-2'] },
  use: { provider: 'codex-2', model: 'gpt' },
  fallback: { by: 'order', order: ['codex-2'], modes: { 'codex-2': 'auto' } },
  favorites: [{ provider: 'codex-2', model: 'gpt' }],
});
const second = p.addProvider({ kind: 'codex' });
const used = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'provider-account-ids.json'), 'utf8'));
const st = s.getSettings(null);
console.log(JSON.stringify({
  ids: [first.id, second.id],
  used,
  caps: st.providerCaps ?? {},
  emails: st.providerEmails ?? {},
  order: st.providerAccountOrder,
  use: st.use,
  fallback: st.fallback,
  favorites: st.favorites,
}));
`,
    );
    assert.deepEqual(out.ids, ['codex', 'codex-3']);
    assert.ok((out.used as string[]).includes('codex-2'));
    assert.ok((out.used as string[]).includes('codex-3'));
    assert.deepEqual(out.caps, {});
    assert.deepEqual(out.emails, {});
    assert.deepEqual(out.order, { codex: [] });
    assert.equal(out.use, null);
    assert.deepEqual(out.fallback, { by: 'order', order: [], modes: {} });
    assert.deepEqual(out.favorites, []);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('legacy use.provider retires its id and legacy account-order keys are cleaned', () => {
  const ws = workspace();
  try {
    fs.writeFileSync(
      path.join(ws.data, 'providers.json'),
      JSON.stringify([
        { id: 'codex', kind: 'codex', name: 'OpenAI Codex', models: [''] },
        { id: 'codex-3', kind: 'codex', name: 'OpenAI Codex 3', models: [''] },
      ]),
    );
    const out = run(
      ws,
      `const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const p = await import('./providers.ts');
const s = await import('./settings.ts');
s.saveSettings({
  use: { provider: 'codex-2', model: 'gpt' },
  providerAccountOrder: {
    'codex-2': ['codex-2'],
    'codex-3': ['codex-3'],
    codex: ['codex-2', 'codex-3'],
  },
});
const added = p.addProvider({ kind: 'codex' });
const st = s.getSettings(null);
const used = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'provider-account-ids.json'), 'utf8'));
console.log(JSON.stringify({ id: added.id, use: st.use, order: st.providerAccountOrder, used }));
`,
    );
    assert.equal(out.id, 'codex-4');
    assert.equal(out.use, null);
    assert.deepEqual(out.order, { codex: ['codex-3'], 'codex-3': ['codex-3'] });
    assert.ok((out.used as string[]).includes('codex-2'));
    assert.ok((out.used as string[]).includes('codex-4'));
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('removeProvider tolerates malformed settings shapes', () => {
  const ws = workspace();
  try {
    const out = run(
      ws,
      `const p = await import('./providers.ts');
const s = await import('./settings.ts');
p.addProvider({ kind: 'codex' });
const second = p.addProvider({ kind: 'codex' });
s.saveSettings({
  providerCaps: 'broken',
  providerEmails: ['not', 'an', 'object'],
  providerAccountOrder: { codex: 'broken' },
  fallback: 'broken',
  favorites: 'broken',
  use: 'broken',
});
p.removeProvider(second.id);
console.log(JSON.stringify({
  second: second.id,
  remaining: p.listProviders().filter((x) => x.id !== 'claude').map((x) => x.id),
}));
`,
    );
    assert.equal(out.second, 'codex-2');
    assert.deepEqual(out.remaining, ['codex']);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('removing a provider drops its grant ids from account orders', () => {
  const ws = workspace();
  try {
    const out = run(
      ws,
      `const p = await import('./providers.ts');
const s = await import('./settings.ts');
const sh = await import('./providersharing.ts');
const first = p.addProvider({ kind: 'codex' });
const second = p.addProvider({ kind: 'codex' });
sh.providerShares.observe(second.id, 'ann', 'old@example.com');
const grant = sh.providerShares.grantIds(second.id)[0];
s.saveSettings({ providerAccountOrder: { codex: [grant, second.id, first.id] } });
p.removeProvider(second.id);
console.log(JSON.stringify({
  grant,
  order: s.getSettings(null).providerAccountOrder,
  grants: sh.providerShares.grantIds(second.id),
}));
`,
    );
    assert.ok(typeof out.grant === 'string' && out.grant.length > 0);
    assert.deepEqual(out.order, { codex: ['codex'] });
    assert.deepEqual(out.grants, []);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('a shared server cleans removed account settings for every person and the server', () => {
  const ws = workspace();
  try {
    fs.writeFileSync(
      path.join(ws.data, 'people.json'),
      JSON.stringify({
        people: [
          {
            id: 'ann',
            name: 'Ann',
            logins: ['ann@example.com'],
            linuxUser: 'td-ann',
            admin: true,
            git: { name: 'Ann', email: 'ann@example.com' },
            gateway: { port: 7391 },
            accountOrder: [],
            allowAgentWake: 'notify',
          },
        ],
      }),
    );
    const out = run(
      ws,
      `const p = await import('./providers.ts');
const s = await import('./settings.ts');
const first = p.addProvider({ kind: 'codex' });
const second = p.addProvider({ kind: 'codex' });
const stale = {
  providerCaps: { [second.id]: { fiveHour: 50 } },
  providerEmails: { [second.id]: 'old@example.com' },
  providerAccountOrder: { codex: [second.id, first.id], [second.id]: [second.id, first.id] },
  use: { provider: second.id, model: 'gpt' },
  fallback: { by: 'order', order: [second.id, first.id], modes: { [second.id]: 'auto' } },
  favorites: [{ provider: second.id, model: 'gpt' }],
};
s.saveSettings(stale, null);
s.saveSettings(stale, 'ann');
p.removeProvider(second.id);
const clean = (who) => {
  const st = s.getSettings(who);
  return {
    caps: st.providerCaps ?? {},
    emails: st.providerEmails ?? {},
    order: st.providerAccountOrder ?? {},
    use: st.use,
    fallback: st.fallback,
    favorites: st.favorites,
  };
};
const want = {
  caps: {},
  emails: {},
  order: { codex: ['codex'] },
  use: null,
  fallback: { by: 'order', order: ['codex'], modes: {} },
  favorites: [],
};
console.log(JSON.stringify({ server: clean(null), ann: clean('ann'), want }));
`,
    );
    assert.deepEqual(out.server, out.want);
    assert.deepEqual(out.ann, out.want);
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});
test('legacy settings ids beyond the next number are retired and cleaned, active accounts keep metadata', () => {
  const ws = workspace();
  try {
    const out = run(
      ws,
      `const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const p = await import('./providers.ts');
const s = await import('./settings.ts');
const first = p.addProvider({ kind: 'codex' });
s.saveSettings({
  providerCaps: { 'codex-9': { fiveHour: 50 } },
  providerEmails: { 'codex-9': 'old@example.com' },
  providerAccountOrder: { codex: ['codex-9'], 'codex-9': ['codex-9'] },
  use: { provider: 'codex-9', model: 'gpt' },
  fallback: { by: 'order', order: ['codex-9'], modes: { 'codex-9': 'auto' } },
  favorites: [{ provider: 'codex-9', model: 'gpt' }],
});
const second = p.addProvider({ kind: 'codex' });
const afterFirst = s.getSettings(null);
s.saveSettings({
  providerCaps: { 'codex-2': { fiveHour: 80 }, 'codex-8': { fiveHour: 20 } },
  providerEmails: { 'codex-2': 'active@example.com', 'codex-8': 'old8@example.com' },
  providerAccountOrder: { codex: ['codex-8', 'codex-2'], 'codex-8': ['codex-8'] },
  fallback: { by: 'order', order: ['codex-8', 'codex-2'], modes: { 'codex-8': 'ask', 'codex-2': 'auto' } },
  favorites: [{ provider: 'codex-8', model: 'gpt' }, { provider: 'codex-2', model: 'gpt' }],
});
const third = p.addProvider({ kind: 'codex' });
const afterSecond = s.getSettings(null);
const used = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA, 'provider-account-ids.json'), 'utf8'));
const view = (st) => ({
  caps: st.providerCaps ?? {},
  emails: st.providerEmails ?? {},
  order: st.providerAccountOrder ?? {},
  use: st.use,
  fallback: st.fallback,
  favorites: st.favorites,
});
console.log(JSON.stringify({
  ids: [first.id, second.id, third.id],
  used,
  afterFirst: view(afterFirst),
  afterSecond: view(afterSecond),
}));
`,
    );
    assert.deepEqual(out.ids, ['codex', 'codex-2', 'codex-3']);
    assert.ok((out.used as string[]).includes('codex-9'));
    assert.ok((out.used as string[]).includes('codex-8'));
    assert.ok((out.used as string[]).includes('codex-2'));
    assert.ok((out.used as string[]).includes('codex-3'));
    assert.deepEqual(out.afterFirst, {
      caps: {},
      emails: {},
      order: { codex: [] },
      use: null,
      fallback: { by: 'order', order: [], modes: {} },
      favorites: [],
    });
    assert.deepEqual(out.afterSecond, {
      caps: { 'codex-2': { fiveHour: 80 } },
      emails: { 'codex-2': 'active@example.com' },
      order: { codex: ['codex-2'] },
      use: null,
      fallback: { by: 'order', order: ['codex-2'], modes: { 'codex-2': 'auto' } },
      favorites: [{ provider: 'codex-2', model: 'gpt' }],
    });
  } finally {
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});
