// A single person's local Messages account. Read chat.db in place; send only to an existing direct chat.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { claimCode, dropCodes, inbound, linkCode, ownWords, registerChannel, runsLate, saveFile, store, toPlainText, type Channel, type InMsg, type OutMsg } from './channels.ts';
import { isMultiplayer } from './people.ts';
import { addChannelApi } from './routes/channels.ts';
import { MEDIA_TYPES, readMediaFor } from './routes/media.ts';
import { readSafe } from './safefile.ts';

const ID = 'imessage';
const APPLE_EPOCH = 978307200000;
const PAGE = 50;
const MAX_ALLOWED = 50;
const CLOCK_SKEW = 5000;
const SEEN = 2000;
const MEDIA_MAX = 20_000_000;
const FILES_MAX = 10;
export const IMESSAGE_SEND_MAX = 20;
const SEND_WINDOW = 10 * 60_000;

const MAC_ONLY = 'iMessage requires Dreamshift to be running on a Mac.';
const SINGLE_USER = 'iMessage requires a single-user Dreamshift server.';
const OFF = 'iMessage is turned off on this server.';
const DISK = 'On the Mac, grant Full Disk Access to the app running Dreamshift so it can read incoming messages. Then try again.';
const DATABASE = 'On the Mac, open Messages and sign in. If Dreamshift still cannot read the Messages database, check Full Disk Access and try again.';
const AUTOMATION = 'On the Mac, allow the app running Dreamshift to control Messages in Privacy & Security › Automation so it can send replies. Then try again.';
const MESSAGES = 'On the Mac, open Messages and make sure iMessage is signed in. Then try again.';

type Target = { sender: string; chat: string };
type Config = {
  enabled: boolean;
  allow: string[];
  added: Record<string, number>;
  afterRow: Record<string, number>;
  cursor: number;
  seen: string[];
  reply: Target | null;
  sent: Record<string, number[]>;
};
const empty = (): Config => ({ enabled: false, allow: [], added: {}, afterRow: {}, cursor: 0, seen: [], reply: null, sent: {} });

type Request = { prompt: boolean } | { chat: string; text: string } | { chat: string; file: string };
type Dependencies = {
  platform: NodeJS.Platform;
  disabled: () => boolean;
  shared: () => boolean;
  open: () => DatabaseSync;
  command: (request: Request) => Promise<number>;
  attachments: string;
  receive: typeof inbound;
  localFile: typeof readMediaFor;
  autoPoll: boolean;
};

// Messages.sdef defines chat (imct) and send (icht/send). Always address the chat by its exact GUID.
// kAEDoNotPromptForUserConsent is set on every background Apple event, including actual sends.
const JXA = `
ObjC.import('Foundation');
ObjC.import('CoreServices');
// Expose the target AEAddressDesc pointer to the bridge as an opaque pointer.
ObjC.bindFunction('AEDeterminePermissionToAutomateTarget', ['int', ['void *', 'unsigned int', 'unsigned int', 'bool']]);
function four(s) { return s.split('').reduce(function(n, c) { return (n << 8) + c.charCodeAt(0); }, 0); }
function run() {
  var input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  var req = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding)));
  var d = $.NSAppleEventDescriptor;
  var app = $.NSBundle.bundleWithPath('/System/Applications/Messages.app');
  if (app.isNil()) return -600;
  var target = d.descriptorWithBundleIdentifier(app.bundleIdentifier);
  function permission(prompt) { return $.AEDeterminePermissionToAutomateTarget(target.aeDesc, four('icht'), four('send'), prompt); }
  var status = permission(req.prompt === true);
  if (status !== 0 || !req.chat) return status;
  var event = d.appleEventWithEventClassEventIDTargetDescriptorReturnIDTransactionID(
    four('icht'), four('send'), target, -1, 0);
  var chat = d.recordDescriptor;
  chat.setDescriptorForKeyword(d.descriptorWithTypeCode(four('imct')), four('want'));
  chat.setDescriptorForKeyword(d.descriptorWithEnumCode(four('ID  ')), four('form'));
  chat.setDescriptorForKeyword(d.descriptorWithString(req.chat), four('seld'));
  chat.setDescriptorForKeyword(d.nullDescriptor, four('from'));
  event.setParamDescriptorForKeyword(chat.coerceToDescriptorType(four('obj ')), four('TO  '));
  var body = req.file ? d.descriptorWithFileURL($.NSURL.fileURLWithPath(req.file)) : d.descriptorWithString(req.text);
  event.setParamDescriptorForKeyword(body, four('----'));
  // Wait for a reply, disallow interaction and never ask for Automation.
  var reply = event.sendEventWithOptionsTimeoutError(0x20013, 12, null);
  if (reply.isNil()) return permission(false) || -1;
  var result = reply.paramDescriptorForKeyword(four('errn'));
  return result.isNil() ? 0 : result.int32Value;
}
`;

export function runMessages(request: Request): Promise<number> {
  const prompt = 'prompt' in request && request.prompt;
  return new Promise((resolve) => {
    const child = execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA], { timeout: prompt ? 40_000 : 15_000 }, (error, stdout) => {
      const answer = stdout.trim();
      resolve(!error && /^-?\d+$/.test(answer) ? Number(answer) : -1);
    });
    child.stdin?.on('error', () => {}); // osascript may already have exited
    child.stdin?.end(JSON.stringify(request));
  });
}

const messagesDir = path.join(os.homedir(), 'Library', 'Messages');

export function openMessages(file = path.join(messagesDir, 'chat.db')): DatabaseSync {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  // access(2) can succeed even when macOS denies open(2). Preserve EPERM before SQLite masks it as CANTOPEN.
  fs.closeSync(fs.openSync(file, 'r'));
  return new DatabaseSync(file, { readOnly: true, timeout: 250 });
}

function senderOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().toLowerCase();
  if (/^[^@\s;]+@[^@\s;.]+(?:\.[^@\s;.]+)+$/.test(id) && id.length <= 254) return id;
  const phone = id.replace(/[ ()-]/g, '');
  return /^\+?[0-9]{7,15}$/.test(phone) ? phone : null;
}

/** Read just the leading NSString in Messages' attributed body. Never instantiate classes from the archive. */
function bodyText(body: Uint8Array | null): string {
  if (!body) return '';
  const data = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (data[0] !== 4 || data.toString('ascii', 2, 13) !== 'streamtyped') return '';
  // NSMutableAttributedString adds a class reference, shifting the NSString marker by one.
  const marker = /NSString\x01[\x94\x95]\x84\x01\+/.exec(data.toString('latin1', 0, 128 + 13));
  if (!marker) return '';
  let offset = marker.index + marker[0].length;
  let size = data[offset++];
  if (size === 0x81 || size === 0x82) {
    const width = size === 0x81 ? 2 : 4;
    if (offset + width > data.length) return '';
    size = data.readUIntLE(offset, width);
    offset += width;
  } else if (size >= 0x80) return '';
  if (!size || offset + size > data.length) return '';
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(offset, offset + size)); }
  catch { return ''; }
}

type Row = { row: number; guid: string; chat: string; sender: string; at: number; text: string | null; body: Uint8Array | null };
const lastRow = (db: DatabaseSync) => Number(db.prepare('SELECT coalesce(max(ROWID), 0) AS row FROM message').get()?.row);

/** Only directly addressed, incoming iMessages. An open link code checks incoming text for that code; attachments
 *  and the shared assistant never see an unapproved conversation's messages. */
function messages(db: DatabaseSync, cursor: number, end: number, allow: string[], linking: boolean): Row[] {
  if (!allow.length && !linking) return [];
  const filter = linking ? '' : `AND lower(h.id) IN (${allow.map(() => '?').join(', ')})`;
  return db.prepare(`
    SELECT DISTINCT m.ROWID AS row, m.guid, c.guid AS chat, h.id AS sender,
      ${APPLE_EPOCH} + CASE WHEN m.date > 1000000000000 THEN m.date / 1000000.0 ELSE m.date * 1000 END AS at,
      substr(m.text, 1, 65536) AS text,
      CASE WHEN coalesce(m.text, '') = '' AND length(m.attributedBody) <= 262144 THEN m.attributedBody END AS body
    FROM message m
    JOIN handle h ON h.ROWID = m.handle_id
    JOIN chat_message_join j ON j.message_id = m.ROWID
    JOIN chat c ON c.ROWID = j.chat_id
    WHERE m.ROWID > ? AND m.ROWID <= ? AND m.is_from_me = 0
      AND m.service = 'iMessage' AND c.style = 45
      AND c.guid COLLATE NOCASE IN ('iMessage;-;' || h.id, 'any;-;' || h.id)
      AND m.date > 0 AND coalesce(m.item_type, 0) = 0 AND coalesce(m.associated_message_type, 0) = 0
      ${filter}
    ORDER BY m.ROWID LIMIT ${PAGE}
  `).all(cursor, end, ...(linking ? [] : allow)) as Row[];
}

function loadFiles(db: DatabaseSync, row: number, root: string, person: string | null): Pick<InMsg, 'files' | 'lostFile'> {
  const attachments = db.prepare(`
    SELECT a.filename FROM message_attachment_join j LEFT JOIN attachment a ON a.ROWID = j.attachment_id
    WHERE j.message_id = ? ORDER BY a.ROWID LIMIT ?
  `).all(row, FILES_MAX + 1);
  if (!attachments.length) return {};
  const files: string[] = [];
  for (const { filename } of attachments.slice(0, FILES_MAX)) {
    if (typeof filename !== 'string') continue;
    const file = filename.startsWith('~/') ? path.join(os.homedir(), filename.slice(2)) : filename;
    if (!path.isAbsolute(file)) continue;
    try {
      // Resolve the parent only. A symlink in place of Attachments cannot authorize its destination.
      const allowed = path.join(fs.realpathSync(path.dirname(root)), path.basename(root));
      const bytes = readSafe(file, { roots: [allowed], maxBytes: MEDIA_MAX });
      if (bytes && bytes.length <= MEDIA_MAX) files.push(saveFile(bytes, path.basename(file), ID, person));
    } catch {
      // The attachment may be awaiting download or have been removed in Messages.
    }
  }
  return { files, lostFile: files.length < attachments.length ? 'failed' : false };
}

function diskProblem(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code;
  return code === 'EACCES' || code === 'EPERM' || /permission denied|not authorized/i.test(String(e)) ? DISK : DATABASE;
}
const automationProblem = (code: number) => code === -1743 || code === -1744 ? AUTOMATION : MESSAGES;

export function createIMessage(d: Dependencies) {
  const files = store(ID, empty);
  let issue: string | undefined;
  let ready = false;
  let generation = 0;
  let polling = false;
  let starting: Promise<void> | undefined;
  let linkUntil = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const late = new Set<string>();
  const pending = new Set<{ sender: string; remaining: number }>();

  const unavailableReason = (person: string | null = null) => d.platform !== 'darwin' ? MAC_ONLY : d.disabled() ? OFF : d.shared() || person !== null ? SINGLE_USER : undefined;
  const available = () => !unavailableReason();
  const linked = (person: string | null) => available() && person === null && files.read(person).allow.length > 0;
  const live = (person: string | null) => available() && person === null && ready && !!files.read(person).reply;
  const status = (person: string | null) => {
    const reason = unavailableReason(person);
    const cfg = reason ? empty() : files.read(person);
    const state = reason ? 'off' : issue ? 'error' : ready ? 'connected' : cfg.enabled ? 'connecting' : 'off';
    const linkPending = !reason && linkUntil > Date.now();
    // A different device can replace the pending code. Return its expiry, never the code itself.
    return { available: !reason, reason, state, bot: null, enabled: cfg.enabled, allow: cfg.allow, linked: cfg.allow.length > 0, linkPending, until: linkPending ? linkUntil : undefined, error: reason ? undefined : issue };
  };

  function check(person: string | null) {
    const reason = unavailableReason(person);
    if (reason) throw new Error(reason);
  }

  async function send(person: string | null, msg: OutMsg, only?: Target) {
    check(person);
    const cfg = files.read(person);
    const sending = generation;
    const target = only ?? cfg.reply;
    const noTarget = () => new Error(ownWords(person, 'iMessage needs an incoming message from an allowed conversation before it can reply.'));
    if (!ready || !target || !cfg.allow.includes(target.sender)) throw noTarget();
    const { sender } = target;
    const limit = () => new Error(ownWords(person, 'iMessage has reached its send limit for this conversation. Try again in 10 minutes.'));
    let room = IMESSAGE_SEND_MAX - (cfg.sent[sender] ?? []).filter((at) => at > Date.now() - SEND_WINDOW).length;
    for (const batch of pending) if (batch.sender === sender) room -= batch.remaining;
    const out: ({ text: string } | { file: string })[] = msg.parts.filter((text) => text.trim()).map((text) => ({ text }));
    if (out.length > room) throw limit();

    const batch = { sender, remaining: 0 };
    const dir = msg.media.length ? fs.mkdtempSync(path.join(os.tmpdir(), 'dreamshift-imessage-')) : undefined;
    try {
      for (const [i, f] of msg.media.entries()) {
        if (!MEDIA_TYPES.includes(path.extname(f).toLowerCase())) continue;
        const bytes = d.localFile(person, f, MEDIA_MAX);
        if (!bytes || bytes.length > MEDIA_MAX) continue;
        if (out.length >= room) throw limit();
        const file = path.join(dir!, `${i}-${path.basename(f)}`);
        fs.writeFileSync(file, bytes, { mode: 0o600 });
        out.push({ file });
      }
      // Reserve the whole batch, but start each part's ten minutes just before its Apple event.
      // Persist even a timed-out attempt: Messages may have accepted it.
      batch.remaining = out.length;
      pending.add(batch);
      for (const body of out) {
        const current = files.read(person);
        if (!ready || !available() || sending !== generation || !current.allow.includes(sender) || (!only && current.reply?.chat !== target.chat)) throw noTarget();
        const now = Date.now();
        const recent = Object.fromEntries(Object.entries(current.sent).filter(([, times]) => times.some((at) => at > now - SEND_WINDOW)));
        recent[sender] = [...(recent[sender] ?? []).filter((at) => at > now - SEND_WINDOW), now];
        files.write(person, { sent: recent });
        batch.remaining--;
        const code = await d.command({ chat: target.chat, ...body });
        if (code !== 0) {
          if (sending === generation && [-1743, -1744, -600].includes(code)) pause(automationProblem(code));
          throw new Error(automationProblem(code));
        }
      }
    } finally {
      pending.delete(batch);
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  function cancelLink() {
    linkUntil = 0;
    dropCodes(null, ID);
  }

  function pause(error?: string) {
    generation++;
    ready = false;
    issue = error;
    pending.clear();
    cancelLink();
    if (timer) clearInterval(timer);
    timer = undefined;
  }

  async function handle(db: DatabaseSync, row: Row) {
    const person = null;
    const cfg = files.read(person);
    const sender = senderOf(row.sender);
    if (!sender || !row.guid || cfg.seen.includes(row.guid)) {
      files.write(person, { cursor: row.row });
      return;
    }
    const text = (row.text || bodyText(row.body)).replace(/\uFFFC/g, '').trim();
    const isCode = /^TD-[0-9a-f]{8}$/i.test(text);
    const joined = isCode && linkUntil > Date.now()
      && cfg.allow.length < MAX_ALLOWED && claimCode(ID, person, text);
    const cursor = row.row;
    // The sender's clock can lag. Exclude rows already present at approval and older history synced later.
    const beforeApproval = cursor <= (cfg.afterRow[sender] ?? 0) || row.at < (cfg.added[sender] ?? 0);
    if (!joined && (!cfg.allow.includes(sender) || isCode || beforeApproval)) {
      files.write(person, { cursor });
      return;
    }
    const seen = [...cfg.seen.slice(-(SEEN - 1)), row.guid];
    const target = { sender, chat: row.chat };
    if (joined) {
      linkUntil = 0;
      files.write(person, { cursor, seen, allow: [...new Set([...cfg.allow, sender])], reply: target });
      await send(person, { parts: [ownWords(person, 'Linked. Write here any time to talk to your Dreamshift agent.')], media: [] }, target);
      return;
    }
    files.write(person, { cursor, seen }); // Save before a task can start, even if its run or a send fails.
    if (!await runsLate(person, row.at, late, sender, (text) => send(person, { parts: [text], media: [] }, target))) return;
    if (!ready || !available() || !files.read(person).allow.includes(sender)) return;
    const media = loadFiles(db, row.row, d.attachments, person);
    if (!text && !media.files?.length && !media.lostFile) return;
    files.write(person, { reply: target });
    await d.receive(person, ID, { text, ...media });
  }

  async function poll() {
    if (!available() || !ready || polling) return;
    const reading = generation;
    const current = () => ready && available() && reading === generation;
    polling = true;
    let db: DatabaseSync | undefined;
    try {
      db = d.open();
      if (!current()) return;
      const cfg = files.read(null);
      const end = lastRow(db);
      if (end < cfg.cursor) {
        pause(DATABASE); // The database was replaced. Require an explicit new baseline.
        return;
      }
      if (end === cfg.cursor) return;
      const rows = messages(db, cfg.cursor, end, cfg.allow, linkUntil > Date.now());
      for (const row of rows) {
        if (!current()) return;
        try { await handle(db, row); }
        catch { console.error('[imessage] Could not handle an incoming message.'); }
      }
      if (current() && rows.length < PAGE) files.write(null, { cursor: end });
    } catch (e) {
      if (current() && !/database is (locked|busy)/i.test(String(e))) pause(diskProblem(e));
    } finally {
      db?.close();
      polling = false;
    }
  }

  function resume() {
    ready = true;
    issue = undefined;
    if (!d.autoPoll) return;
    void poll();
    timer ??= setInterval(() => void poll(), 3000);
    timer.unref();
  }

  function connect(prompt: boolean) {
    return starting ??= checkMessages(prompt).finally(() => { starting = undefined; });
  }

  async function checkMessages(prompt: boolean) {
    let baseline: number;
    try {
      const db = await d.open();
      try {
        baseline = lastRow(db);
        messages(db, baseline, baseline, [], true); // Verify the schema before asking for Automation.
      } finally { db.close(); }
    } catch (e) {
      pause(diskProblem(e));
      return;
    }
    if (!available()) return;
    const cfg = files.read(null);
    if (!prompt && baseline < cfg.cursor) {
      pause(DATABASE); // A restart must not bypass the explicit new baseline required by poll().
      return;
    }
    const code = await d.command({ prompt }).catch(() => -1);
    if (!available()) return;
    if (code !== 0) {
      pause(automationProblem(code));
      return;
    }
    if (!cfg.enabled || baseline < cfg.cursor) files.write(null, { enabled: true, cursor: baseline, afterRow: {}, reply: null });
    resume();
  }

  const api = {
    available, unavailableReason, status,
    async setup(person: string | null) {
      check(person);
      if (!ready) await connect(true);
      return status(person);
    },
    link(person: string | null) {
      check(person);
      if (!ready) throw new Error(ownWords(person, issue ?? 'Turn on iMessage first.'));
      if (files.read(person).allow.length >= MAX_ALLOWED) throw new Error(ownWords(person, 'Remove an allowed iMessage address before linking another.'));
      const code = linkCode(person, ID);
      linkUntil = code.until;
      return { ...status(person), ...code };
    },
    allow(person: string | null, ids: unknown) {
      check(person);
      const cfg = files.read(person);
      if (!cfg.enabled) throw new Error(ownWords(person, 'Turn on iMessage first.'));
      if (!Array.isArray(ids) || ids.length > MAX_ALLOWED) throw new Error(ownWords(person, 'Provide up to 50 iMessage addresses.'));
      const allow = [...new Set(ids.map(senderOf))];
      if (allow.some((id) => !id)) throw new Error(ownWords(person, 'Enter an iMessage phone number or Apple Account email address.'));
      const list = allow as string[];
      let baseline = 0;
      // Only relax the timestamp cutoff with a local row boundary. Never reopen Messages while paused.
      if (ready && list.some((id) => !cfg.allow.includes(id))) {
        try {
          const db = d.open();
          try { baseline = lastRow(db); } finally { db.close(); }
        } catch (e) { throw new Error(ownWords(person, diskProblem(e))); }
      }
      const since = Date.now() - (ready ? CLOCK_SKEW : 0);
      const added = Object.fromEntries(list.map((id) => [id, cfg.allow.includes(id) ? (cfg.added[id] ?? 0) : since]));
      const afterRow = Object.fromEntries(list.map((id) => [id, cfg.allow.includes(id) ? (cfg.afterRow[id] ?? 0) : baseline]));
      files.write(person, { allow: list, added, afterRow, reply: cfg.reply && list.includes(cfg.reply.sender) ? cfg.reply : null });
      cancelLink(); // Settings drops the displayed code when saving who may write.
      return status(person);
    },
    unlink(person: string | null) {
      check(person);
      if (starting) throw new Error(ownWords(person, 'Wait for iMessage setup to finish.'));
      pause();
      files.write(person, empty());
      late.clear();
      return status(person);
    },
  };
  const channel: Channel = {
    id: ID, label: 'iMessage', available, unavailableReason, linked, live, send,
    format: toPlainText, maxLen: 3500, mediaMax: MEDIA_MAX, maxFile: MEDIA_MAX,
  };
  return {
    api, channel, poll,
    async start() {
      if (available() && files.read(null).enabled) await connect(false);
    },
  };
}

const imessage = createIMessage({
  platform: process.platform,
  disabled: () => process.env.TASKDESK_IMESSAGE === 'off' || process.env.TASKDESK_DEMO === '1',
  shared: isMultiplayer, open: openMessages, command: runMessages, attachments: path.join(messagesDir, 'Attachments'),
  receive: inbound, localFile: readMediaFor, autoPoll: true,
});
registerChannel(imessage.channel);
addChannelApi('imessage', imessage.api);
export const startIMessage = imessage.start;
