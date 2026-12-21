// Removing an address from the email allowlist must stop the agent writing to it. The reply address (cfg.to) and thread
// followed the last allowed sender; taking that sender off the list while another stays left live() true and sent every
// proactive mail (scheduled briefings, chat mirror lines, connector notices) to the removed address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-emailallow-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(dir, 'home'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = path.join(dir, 'home');
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.TASKDESK_KIT_SECRETS = 'file';

const box = path.join(data, 'channels', 'email', 'local');
fs.mkdirSync(box, { recursive: true });
const configFile = path.join(box, 'config.json');
const secretFile = path.join(box, 'secret.json');
const thread = { id: '<old@example.com>', refs: ['<old@example.com>'], subject: 'Old thread' };
const writeConfig = (to: string) => fs.writeFileSync(configFile, JSON.stringify({ address: 'agent@example.com', allow: ['bob@example.com', 'ann@example.com'], to, thread, uidValidity: null, lastUid: 0 }));
fs.writeFileSync(secretFile, JSON.stringify({ user: 'agent@example.com', password: 'app-password', imap: { host: 'imap.example.com', port: 993, secure: true }, smtp: { host: 'smtp.example.com', port: 465, secure: true }, authserv: ['example.com'] }));

const nodemailer = (await import('nodemailer')).default;
const email = await import('./email.ts');

test('removing the reply address from the allowlist clears it and stops proactive mail to it', async () => {
  writeConfig('bob@example.com');
  process.env.TASKDESK_EMAIL_PLAIN = '1';
  const sent: { to?: unknown; text?: string }[] = [];
  const orig = nodemailer.createTransport;
  nodemailer.createTransport = (() => ({ sendMail: async (m: { to?: unknown; text?: string }) => (sent.push(m), { messageId: `<m${sent.length}@example.com>` }) })) as never;
  try {
    const status = email.setEmailAllow(null, ['ann@example.com']);
    assert.deepEqual(status.allow, ['ann@example.com']);
    const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8')) as { to?: string | null; thread?: unknown };
    assert.equal(cfg.to ?? null, null, 'the removed reply address is cleared');
    assert.equal(cfg.thread ?? null, null, 'its old thread is cleared');
    // Even if a send is attempted (a scheduled briefing), nothing goes to the removed address.
    await email.emailChannel.send(null, { parts: ['Private update'], media: [], choices: [] } as never);
    assert.equal(sent.some((m) => String(m.to).includes('bob@example.com')), false, 'no mail to the removed address');
    assert.equal(sent.length, 0, 'no mail is sent while no allowed sender wrote');
  } finally {
    nodemailer.createTransport = orig;
    delete process.env.TASKDESK_EMAIL_PLAIN;
  }
});

test('keeping the reply address on the allowlist keeps the thread (control)', () => {
  writeConfig('bob@example.com');
  email.setEmailAllow(null, ['bob@example.com', 'ann@example.com']);
  const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8')) as { to?: string | null; thread?: { id?: string } | null };
  assert.equal(cfg.to, 'bob@example.com');
  assert.equal(cfg.thread?.id, thread.id);
});
