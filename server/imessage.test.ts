import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import type { InMsg } from './channels.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-imessage-'));
process.env.TASKDESK_DATA = path.join(root, 'data');
const { createIMessage, IMESSAGE_SEND_MAX, openMessages } = await import('./imessage.ts');
const { channelDir } = await import('./channels.ts');
after(() => fs.rmSync(root, { recursive: true, force: true }));

const ADA = '+1 555 0100'.replaceAll(' ', '');
const BO = 'bo@example.com';
type Options = Parameters<typeof createIMessage>[0];
type Command = Parameters<Options['command']>[0];

function fixture() {
  fs.rmSync(channelDir('imessage', null), { recursive: true, force: true });
  const dir = fs.mkdtempSync(path.join(root, 'fixture-'));
  const attachments = path.join(dir, 'Attachments');
  fs.mkdirSync(attachments);
  const file = path.join(dir, 'chat.db');
  const received: InMsg[] = [];
  const sent: Command[] = [];
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE message (guid TEXT, text TEXT, attributedBody BLOB, date INTEGER, handle_id INTEGER,
      is_from_me INTEGER DEFAULT 0, service TEXT, item_type INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0);
    CREATE TABLE handle (id TEXT);
    CREATE TABLE chat (guid TEXT, style INTEGER);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    CREATE TABLE attachment (filename TEXT);
    CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
    INSERT INTO handle VALUES ('${ADA}'), ('${BO}');
    INSERT INTO chat VALUES ('iMessage;-;${ADA}', 45), ('any;-;Bo@Example.com', 45), ('iMessage;+;group', 43),
      ('any;+;${BO}', 45), ('any;-;${BO}', 43);
  `);
  db.close();

  function add({ text = 'hello', sender = 1, chat = sender, service = 'iMessage', files = [] }:
    { text?: string; sender?: number; chat?: number; service?: string; files?: string[] } = {}) {
    const db = new DatabaseSync(file);
    try {
      const row = db.prepare('INSERT INTO message(guid, text, date, handle_id, service) VALUES (?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), text, BigInt(Date.now() + 1 - 978307200000) * 1_000_000n, sender, service).lastInsertRowid;
      db.prepare('INSERT INTO chat_message_join VALUES (?, ?)').run(chat, row);
      for (const attachment of files) {
        const id = db.prepare('INSERT INTO attachment VALUES (?)').run(attachment).lastInsertRowid;
        db.prepare('INSERT INTO message_attachment_join VALUES (?, ?)').run(row, id);
      }
    } finally { db.close(); }
  }
  const options: Options = {
    platform: 'darwin', autoPoll: false, attachments, disabled: () => false, shared: () => false,
    open: () => openMessages(file),
    async command(command) { sent.push(command); return 0; },
    async receive(_person, _channel, message) { received.push(message); },
    localFile: () => null,
  };
  return { ...createIMessage(options), add, options, sent, received, attachments, dir, file };
}

test('setup checks Full Disk Access before asking for Automation', async (t) => {
  const f = fixture();
  let diskDenied = true;
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', (...args: Parameters<typeof open>) => {
    if (diskDenied && args[0] === f.file && args[1] === 'r') {
      throw Object.assign(new Error('Operation not permitted'), { code: 'EPERM' });
    }
    return open(...args);
  });
  const status = await f.api.setup(null);
  assert.equal(status.state, 'error');
  assert.match(status.error!, /grant Full Disk Access/);
  assert.deepEqual(f.sent, []);

  diskDenied = false;
  assert.equal((await f.api.setup(null)).state, 'connected');
  assert.deepEqual(f.sent, [{ prompt: true }]);
});

test('a direct link code allows only its sender and can be used once', async () => {
  const f = fixture();
  await f.api.setup(null);
  const { code } = f.api.link(null);
  f.add({ text: code, chat: 3 });
  f.add({ text: 'unapproved sender' });
  await f.poll();
  assert.deepEqual(f.api.status(null).allow, []);
  assert.equal(f.received.length, 0);

  f.add({ text: code });
  f.add({ text: code, sender: 2 });
  f.add({ text: '1' });
  await f.poll();
  assert.deepEqual(f.api.status(null).allow, [ADA]);
  assert.equal(f.api.status(null).linkPending, false);
  assert.deepEqual(f.received.map((message) => message.text), ['1']);

  f.api.allow(null, []);
  f.add({ text: 'removed' });
  await f.poll();
  assert.equal(f.received.length, 1);
  await assert.rejects(f.channel.send(null, { parts: ['after removal'], media: [] }));
});

test('only one-to-one iMessage chats matching the sender can reach the assistant', async () => {
  const f = fixture();
  await f.api.setup(null);
  f.api.allow(null, [ADA, BO]);
  f.add({ chat: 2, text: 'wrong sender' });
  f.add({ sender: 2, service: 'SMS', text: 'SMS' });
  f.add({ chat: 3, text: 'group' });
  f.add({ sender: 2, chat: 4, text: 'group GUID' });
  f.add({ sender: 2, chat: 5, text: 'group style' });
  f.add({ sender: 2, text: 'direct' });
  await f.poll();
  assert.deepEqual(f.received.map((message) => message.text), ['direct']);
  await f.channel.send(null, { parts: ['reply'], media: [] });
  assert.deepEqual(f.sent.at(-1), { chat: 'any;-;Bo@Example.com', text: 'reply' });
});

test('attachments must resolve inside the real Messages Attachments folder', async () => {
  const f = fixture();
  const photo = path.join(f.attachments, 'photo.jpg');
  const unrelated = path.join(f.dir, 'other.jpg');
  const link = path.join(f.attachments, 'link.jpg');
  fs.writeFileSync(photo, 'photo');
  fs.writeFileSync(unrelated, 'private');
  fs.symlinkSync(unrelated, link);
  await f.api.setup(null);
  f.api.allow(null, [ADA]);
  f.add({ files: [photo, unrelated, link] });
  await f.poll();
  assert.equal(f.received[0].lostFile, 'failed');
  assert.deepEqual(f.received[0].files?.map((file) => fs.readFileSync(file, 'utf8')), ['photo']);

  fs.rmSync(f.attachments, { recursive: true });
  fs.symlinkSync(f.dir, f.attachments, 'dir');
  f.add({ files: [path.join(f.attachments, 'other.jpg')] });
  await f.poll();
  assert.deepEqual([f.received[1].files, f.received[1].lostFile], [[], 'failed']);
});

test('the outbound cap covers whole batches, persists across restart, and is per conversation', async () => {
  const f = fixture();
  await f.api.setup(null);
  f.api.allow(null, [ADA, BO]);
  f.add();
  await f.poll();
  const batch = { parts: Array.from({ length: IMESSAGE_SEND_MAX }, () => 'part'), media: [] };
  await f.channel.send(null, batch);
  await assert.rejects(f.channel.send(null, { parts: ['one more'], media: [] }), /send limit/);
  const restarted = createIMessage(f.options);
  await restarted.start();
  await assert.rejects(restarted.channel.send(null, { parts: ['still capped'], media: [] }), /send limit/);
  f.add({ sender: 2 });
  await restarted.poll();
  await restarted.channel.send(null, { parts: ['different conversation'], media: [] });
  assert.deepEqual(f.sent.at(-1), { chat: 'any;-;Bo@Example.com', text: 'different conversation' });
});

test('the rolling limit reserves concurrent parts and counts each at its own send time', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const f = fixture();
  await f.api.setup(null);
  f.api.allow(null, [ADA]);
  f.add();
  await f.poll();
  const batch = { parts: Array(IMESSAGE_SEND_MAX).fill('part'), media: [] };
  const sending = f.channel.send(null, batch);
  const concurrent = f.channel.send(null, { parts: ['extra'], media: [] });
  now += 1000;
  await assert.rejects(concurrent, /send limit/);
  await sending;
  now += 10 * 60_000 - 500; // Only the first part has left the window.
  await assert.rejects(f.channel.send(null, batch), /send limit/);
  await f.channel.send(null, { parts: ['one'], media: [] });
});
