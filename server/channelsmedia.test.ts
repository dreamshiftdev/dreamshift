// POST /api/chat/send with files: a file the messenger cannot send is an error for the agent, and nothing goes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chm-'));
const data = path.join(dir, 'data');
const uploads = path.join(data, 'uploads');
const peopleHome = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chm-home-'));
fs.mkdirSync(uploads, { recursive: true });
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PEOPLE_HOME = peopleHome;

const ch = await import('./channels.ts');
const wa = await import('./whatsapp.ts');
const { reloadPeople } = await import('./people.ts');

const sent: { parts: string[]; media: string[] }[] = [];
let up = true;
let maxBytes: number | undefined;
ch.registerChannel({
  id: 'telegram',
  label: 'Fake',
  available: () => true,
  live: () => up,
  linked: () => true,
  format: (md) => md,
  maxLen: 4000,
  get mediaMax() {
    return maxBytes;
  },
  async send(_p, msg) {
    sent.push(msg);
  },
});
const file = (name: string, folder = uploads, content: string | Buffer = 'x') => {
  fs.mkdirSync(folder, { recursive: true });
  const p = path.join(folder, name);
  fs.writeFileSync(p, content);
  return p;
};
const log = () => {
  const d = path.join(data, 'whatsapp', 'local', 'chat');
  return fs.existsSync(d) ? fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join('') : '';
};

test('a file that can go out goes out', async () => {
  const ok = file('ok.png');
  assert.deepEqual(await ch.sendText(null, 'The chart', [ok]), { ok: true });
  assert.deepEqual(sent.pop()?.media, [ok]);
  assert.match(log(), /\[sent ok\.png\]/);
});

const bad: [string, () => unknown, RegExp][] = [
  ['missing', () => [path.join(uploads, 'missing.png')], /missing\.png/],
  ['in another folder', () => [file('chart.png', path.join(dir, 'project'))], /chart\.png/],
  ['of another type', () => [file('report.pdf')], /report\.pdf/],
  ['one good, one missing', () => [file('good.png'), path.join(uploads, 'gone.png')], /gone\.png/],
  ['a path that is not in a list', () => file('single.png'), /media/],
  ['an object instead of a path', () => [{ path: file('object.png') }], /media/],
];
for (const [name, media, says] of bad) {
  test(`a file that cannot go out is an error, and nothing is sent or logged: ${name}`, async () => {
    sent.length = 0;
    const before = log();
    await assert.rejects(ch.sendText(null, 'The chart', media()), says);
    assert.equal(sent.length, 0);
    assert.equal(log(), before);
  });
}

test('a file over the messenger size limit is an error, and nothing is sent or logged', async () => {
  sent.length = 0;
  const before = log();
  maxBytes = 100;
  try {
    const big = file('big.png', uploads, Buffer.alloc(101, 1));
    await assert.rejects(ch.sendText(null, 'Too big', [big]), /big\.png/);
    assert.equal(sent.length, 0);
    assert.equal(log(), before);
  } finally {
    maxBytes = undefined;
  }
});

test('multiplayer: another person file is an error, and nothing is sent or logged', async () => {
  const mk = (id: string, name: string) => ({
    id,
    name,
    logins: [`${id}@example.com`],
    linuxUser: `td-${id}`,
    admin: false,
    git: { name, email: `${id}@example.com` },
    gateway: { port: 7400 },
    accountOrder: [],
    allowAgentWake: 'no',
  });
  fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [mk('ann', 'Ann'), mk('bob', 'Bob')] }));
  reloadPeople();
  try {
    const bobShot = file('secret.png', path.join(peopleHome, 'td-bob', 'ui-walkthroughs'));
    sent.length = 0;
    await assert.rejects(ch.sendText('ann', 'Leak check', [bobShot]), /secret\.png/);
    assert.equal(sent.length, 0);
  } finally {
    fs.rmSync(path.join(data, 'people.json'), { force: true });
    reloadPeople();
  }
});

test('WhatsApp: a video type it does not take is an error too', async () => {
  up = false;
  const handlers: Record<string, (u: unknown) => void> = {};
  const out: object[] = [];
  wa.setBaileysForTest({
    useMultiFileAuthState: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
    fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1] }),
    makeWASocket: () => ({
      user: { id: '15550188:7@s.whatsapp.net' },
      ev: { on: (n: string, fn: (u: unknown) => void) => void (handlers[n] = fn) },
      end() {},
      logout: async () => {},
      sendMessage: async (_to: string, m: object) => (out.push(m), { key: { id: String(out.length) }, message: {} }),
    }),
    makeCacheableSignalKeyStore: (k: unknown) => k,
    Browsers: { ubuntu: () => ['Ubuntu', 'Chrome', '1'] },
    DisconnectReason: { loggedOut: 401, restartRequired: 515 },
  } as never);
  try {
    wa.setAllow({ person: null, actor: { kind: 'system' } } as never, ['+1 555 0177']);
    const linking = wa.link(null);
    for (let i = 0; !handlers['connection.update'] && i < 200; i++) await new Promise((r) => setTimeout(r, 10));
    handlers['connection.update']({ qr: 'qr-data' });
    await linking;
    handlers['connection.update']({ connection: 'open' });
    await ch.sendText(null, 'A picture', [file('wa.png')]);
    assert.deepEqual(out.map((m) => Object.keys(m)[0]), ['text', 'image']);
    out.length = 0;
    await assert.rejects(ch.sendText(null, 'The walkthrough', [file('walk.webm')]), /walk\.webm/);
    assert.equal(out.length, 0);
  } finally {
    wa.setBaileysForTest(null);
    up = true;
  }
});
