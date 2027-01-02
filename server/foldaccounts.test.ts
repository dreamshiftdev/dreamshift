// One provider per agent on GET /api/providers (routes/accounts.ts foldAccounts): the accounts sit under their agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CODEX = { id: 'codex', kind: 'codex', name: 'OpenAI Codex', models: [''] };

test('foldAccounts: one Codex with its accounts, ready while one is, limited only while all are', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fold-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fold-home-'));
  fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([CODEX, { ...CODEX, id: 'codex-2', name: 'Codex 2' }, { ...CODEX, id: 'codex-3', name: 'Codex 3' }]));
  const code = `
    const { foldAccounts } = await import('./routes/accounts.ts');
    const s = await import('./settings.ts');
    s.saveSettings({ providerAccountOrder: { codex: ['codex-2'] } });
    const st = (id, more) => ({ id, kind: 'codex', name: id, models: [''], engine: 'codex', caps: {}, editableUrl: false, status: id + ' ok', ...more });
    const claude = { ...st('claude', { ready: true }), kind: 'claude' };
    const usage = (pct) => [{ label: '5-hour', pct }];
    const a = foldAccounts([claude, st('codex', { ready: false }), st('codex-2', { ready: true, limitedUntil: 99, usage: usage(100) }), st('codex-3', { ready: true, usage: usage(20) })], null);
    const b = foldAccounts([claude, st('codex', { ready: true, limitedUntil: 50 }), st('codex-2', { ready: true, limitedUntil: 99 }), st('codex-3', { ready: true, limitedUntil: 70 })], null);
    const c = a.find((p) => p.id === 'codex');
    console.log(JSON.stringify({ ids: a.map((p) => p.id), accountIds: c.accountIds, ready: c.ready, status: c.status, usage: c.usage, limited: c.limitedUntil ?? null, allLimited: b.find((p) => p.id === 'codex').limitedUntil }));
  `;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^TASKDESK_/.test(k)));
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { cwd: here, env: { ...clean, HOME: home, TASKDESK_MODE: 'server', TASKDESK_DATA: data, TASKDESK_ACCOUNT_USAGE: 'off' } as NodeJS.ProcessEnv, encoding: 'utf8' });
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop()!);
  assert.deepEqual(out.ids, ['claude', 'codex']);
  // The person's order first (codex-2), then the agent itself, then the rest by number.
  assert.deepEqual(out.accountIds, ['codex-2', 'codex', 'codex-3']);
  assert.equal(out.ready, true);
  // A new task takes codex-3 (codex-2 is limited, codex signed out): its status and usage show.
  assert.equal(out.status, 'codex-3 ok');
  assert.deepEqual(out.usage, [{ label: '5-hour', pct: 20 }]);
  assert.equal(out.limited, null);
  assert.equal(out.allLimited, 50);
});

test('foldAccounts: duplicate reported email on a second account is marked not ready', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fold-dup-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fold-dup-home-'));
  const AGY = { id: 'antigravity', kind: 'antigravity', name: 'Google Antigravity', models: [''] };
  fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([
    AGY,
    { ...AGY, id: 'antigravity-2', name: 'Antigravity 2' },
    { ...AGY, id: 'antigravity-3', name: 'Antigravity 3' },
  ]));
  const code = `
    const { foldAccounts } = await import('./routes/accounts.ts');
    const st = (id, name, more) => ({ id, kind: 'antigravity', name, models: [''], engine: 'antigravity', caps: {}, editableUrl: false, status: 'Ready', ...more });
    const claude = { ...st('claude', 'Claude', { ready: true }), kind: 'claude' };
    const usage = [{ label: '5-hour', pct: 15 }];
    const folded = foldAccounts([
      claude,
      st('antigravity', 'Google Antigravity', { ready: true, email: 'same@example.org', emailReported: true, usage }),
      st('antigravity-2', 'Antigravity 2', { ready: true, email: 'SAME@example.org', emailReported: true, usage }),
      st('antigravity-3', 'Antigravity 3', { ready: true, email: 'other@example.org', emailReported: true, usage }),
    ], null);
    const agy = folded.find((p) => p.id === 'antigravity');
    console.log(JSON.stringify(agy.accounts.map((a) => ({ id: a.id, ready: a.ready, hasUsage: !!a.usage, status: a.status }))));
  `;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^TASKDESK_/.test(k)));
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { cwd: here, env: { ...clean, HOME: home, TASKDESK_MODE: 'server', TASKDESK_DATA: data, TASKDESK_ACCOUNT_USAGE: 'off' } as NodeJS.ProcessEnv, encoding: 'utf8' });
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop()!) as { id: string; ready: boolean; hasUsage: boolean; status: string }[];
  assert.equal(out[0].id, 'antigravity');
  assert.equal(out[0].ready, true);
  assert.equal(out[0].hasUsage, true);
  assert.equal(out[1].id, 'antigravity-2');
  assert.equal(out[1].ready, false);
  assert.equal(out[1].hasUsage, false);
  assert.match(out[1].status, /already added on Google Antigravity/);
  assert.equal(out[2].id, 'antigravity-3');
  assert.equal(out[2].ready, true);
});

test('foldAccounts: limited once every ready account is limited, ignoring signed-out and duplicate accounts', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fold-lim-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fold-lim-home-'));
  const AGY = { id: 'antigravity', kind: 'antigravity', name: 'Google Antigravity', models: [''] };
  const OR = { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', models: [''] };
  fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([
    CODEX,
    { ...CODEX, id: 'codex-2', name: 'Codex 2' },
    { ...CODEX, id: 'codex-3', name: 'Codex 3' },
    AGY,
    { ...AGY, id: 'antigravity-2', name: 'Antigravity 2' },
    OR,
  ]));
  const code = `
    const { foldAccounts } = await import('./routes/accounts.ts');
    const { summarizeLimitOffers } = await import('../web/limitOffers.ts');
    const now = 1_000_000;
    const st = (id, kind, name, more) => ({ id, kind, name, models: [''], engine: kind, caps: {}, editableUrl: false, status: 'Ready', ...more });
    const claude = st('claude', 'claude', 'Claude', { ready: true });
    const openrouter = st('openrouter', 'openrouter', 'OpenRouter', { ready: true, status: 'Key works · $12.00 left' });
    const signedOutFold = foldAccounts([
      claude,
      st('codex', 'codex', 'OpenAI Codex', { ready: false, status: 'Not signed in' }),
      st('codex-2', 'codex', 'Codex 2', { ready: true, limitedUntil: now + 90_000 }),
      st('codex-3', 'codex', 'Codex 3', { ready: true, limitedUntil: now + 30_000 }),
      openrouter,
    ], null);
    const dupFold = foldAccounts([
      claude,
      st('antigravity', 'antigravity', 'Google Antigravity', { ready: true, email: 'same@example.org', emailReported: true, limitedUntil: now + 60_000 }),
      st('antigravity-2', 'antigravity', 'Antigravity 2', { ready: true, email: 'SAME@example.org', emailReported: true }),
    ], null);
    const noneReadyFold = foldAccounts([
      claude,
      st('codex', 'codex', 'OpenAI Codex', { ready: false, limitedUntil: now + 30_000 }),
      st('codex-2', 'codex', 'Codex 2', { ready: false }),
    ], null);
    const codex = signedOutFold.find((p) => p.id === 'codex');
    const agy = dupFold.find((p) => p.id === 'antigravity');
    const none = noneReadyFold.find((p) => p.id === 'codex');
    const offers = summarizeLimitOffers(signedOutFold, 'claude', undefined, now).map((o) => o.id);
    console.log(JSON.stringify({
      codexReady: codex.ready,
      codexLimited: codex.limitedUntil ?? null,
      offers,
      agyReady: agy.ready,
      agyLimited: agy.limitedUntil ?? null,
      noneReady: none.ready,
      noneLimited: none.limitedUntil ?? null,
    }));
  `;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^TASKDESK_/.test(k)));
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { cwd: here, env: { ...clean, HOME: home, TASKDESK_MODE: 'server', TASKDESK_DATA: data, TASKDESK_ACCOUNT_USAGE: 'off' } as NodeJS.ProcessEnv, encoding: 'utf8' });
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop()!);
  assert.equal(out.codexReady, true);
  assert.equal(out.codexLimited, 1_030_000);
  assert.deepEqual(out.offers, ['openrouter']);
  assert.equal(out.agyReady, true);
  assert.equal(out.agyLimited, 1_060_000);
  assert.equal(out.noneReady, false);
  assert.equal(out.noneLimited, null);
});
