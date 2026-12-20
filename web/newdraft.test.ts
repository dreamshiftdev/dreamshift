import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interruptedStart, notStarted, openDraft, readWaiting, rescueStart, startFiles, saveDraft, saveWaiting, shownError, write } from './newdraft.ts';
import { onViewOnly, setViewOnly, VIEW_ONLY } from './api.ts';

test('a failed start waits across a reopen and further edits to another draft', () => {
  saveDraft('Write the release notes', 'Docs');
  saveWaiting([{ text: 'Check the totals', project: 'Reports', error: 'Offline' }]);
  assert.deepEqual(openDraft(readWaiting()), { text: 'Write the release notes', project: 'Docs' });
  saveDraft('Write the release notes for Friday', 'Docs');
  assert.equal(openDraft(readWaiting()).text, 'Write the release notes for Friday');
  saveDraft();
  assert.deepEqual(openDraft(readWaiting()), { text: 'Check the totals', project: 'Reports' });
});

test('a failed start keeps its own folder without changing a newer draft (#2736)', () => {
  const failed = { text: 'Check the latest commit', project: null, folder: '~/maintenance' };
  saveWaiting([{ ...failed, error: 'This folder does not exist.' }]);
  saveDraft('Write release notes', null, '~/docs');
  assert.deepEqual(openDraft(readWaiting()), { text: 'Write release notes', project: null, folder: '~/docs' });

  saveDraft();
  const recovered = openDraft(readWaiting());
  assert.deepEqual(recovered, failed);
  saveWaiting([]);
  saveDraft(recovered.text, recovered.project, recovered.folder);
  assert.deepEqual(openDraft([]), failed);
  saveDraft();
  assert.deepEqual(openDraft([]), { text: '', project: null });
});

test('checking a recovered folder replaces only the stale folder error', () => {
  const missing = 'This folder does not exist.';
  assert.equal(shownError(missing, false, VIEW_ONLY, false), missing);
  assert.equal(shownError(missing, false, VIEW_ONLY, true), null);
  const model = 'Pick a model for Test first.';
  assert.equal(shownError(model, false, VIEW_ONLY, true), model);
});

test('the offline refusal under New task shows only while the app is view only (#3019)', () => {
  assert.equal(shownError(VIEW_ONLY, true, VIEW_ONLY), VIEW_ONLY);
  assert.equal(shownError(VIEW_ONLY, false, VIEW_ONLY), null);
  // Any other failure of the start stays: it is about the draft, not the connection.
  assert.equal(shownError('Folder not found', false, VIEW_ONLY), 'Folder not found');
  assert.equal(shownError(undefined, true, VIEW_ONLY), null);
});

test('view-only changes reach listeners, once per change', () => {
  const seen: boolean[] = [];
  const off = onViewOnly((v) => seen.push(v));
  setViewOnly(true);
  setViewOnly(true);
  setViewOnly(false);
  off();
  setViewOnly(true);
  setViewOnly(false);
  assert.deepEqual(seen, [true, false]);
});

test('a reload during a start keeps its text under New task with its id; a start that went through leaves it once (#2976, #2973)', () => {
  saveDraft();
  saveWaiting([]);
  // Start cleared the box; the page goes before the task was made: the text waits under New task, not as draft:<id>.
  const d = { text: 'Upload the big log', project: null, id: 'abcd1234' };
  saveWaiting(rescueStart(readWaiting(), d));
  saveWaiting(rescueStart(readWaiting(), d));
  assert.deepEqual(readWaiting(), [d]);
  assert.deepEqual(openDraft(readWaiting()), d);
  // Opened, its id stays with the unchanged text (Start again sends the same id).
  saveDraft(d.text, null, undefined, d.id);
  assert.equal(openDraft([]).id, 'abcd1234');
  // The task did start after all: it shows in the list, and its text does not wait a second time.
  assert.deepEqual(notStarted(readWaiting(), (id) => id === 'abcd1234'), []);
  saveDraft();
  saveWaiting([]);
});

// #2970 (follow-up to #2997): the New task box keeps its files across a reload, but a failed start brought back only its
// text: "[image #1]" stayed in it with no file behind it. The waiting draft now keeps the files it was started with.
test('a failed start keeps its uploaded files with the waiting draft (#2970)', () => {
  const files = [{ path: '/up/shot.png', image: true }, { path: '/up/notes.txt', image: false }];
  saveWaiting([{ text: 'Fix [image #1]', project: null, files, error: 'Offline' }]);
  assert.deepEqual(readWaiting(), [{ text: 'Fix [image #1]', project: null, files }]);
  saveWaiting([{ text: 'No files', project: null }]);
  assert.deepEqual(readWaiting(), [{ text: 'No files', project: null }]);
  saveWaiting([]);
});

test('reloading a pending start keeps the selected folder and already uploaded files', async () => {
  saveDraft();
  const image = { path: '/uploads/screen.png', image: true };
  const doc = { path: '/uploads/notes.txt', image: false };
  let finish!: (file: typeof doc) => void;
  const first = new Promise<typeof doc>((resolve) => { finish = resolve; });
  const files = startFiles([first, Promise.resolve(image), Promise.resolve(null)]);
  await Promise.resolve();
  const draft = { text: 'See [image #1]', project: null, folder: '~/repo', id: 'pending' };
  saveWaiting(rescueStart([], interruptedStart(draft.id, draft.text, { folder: draft.folder, files })));
  assert.deepEqual(openDraft(readWaiting()), { ...draft, files: [image] });
  finish(doc);
  assert.deepEqual(await files.settled, [doc, image]);
  assert.deepEqual(files.uploaded(), [doc, image]);
  saveWaiting([]);
});

test('reload rescues each start once even when two tasks have the same prompt and project', () => {
  const first = { text: 'Run tests', project: null, id: 'aaaa1234' };
  const second = { ...first, id: 'bbbb5678' };
  const both = rescueStart([first], second);
  assert.deepEqual(both, [first, second]);
  assert.equal(rescueStart(both, second), both);
  assert.deepEqual(notStarted(both, (id) => id === first.id), [second]);
  assert.deepEqual(rescueStart([{ text: first.text, project: null }], second).at(-1), second);
});

test("a stale tab taking one draft keeps another tab's later start", () => {
  const a = { text: 'First', project: null };
  const b = { ...a, id: 'second', files: [{ path: 'report', image: false }] };
  saveWaiting([a]);
  const stale = readWaiting();
  saveWaiting([a, b]);
  saveWaiting([], stale);
  assert.deepEqual(readWaiting(), [b]);
  saveWaiting([]);
});

test('adding a failed start does not resurrect a draft taken elsewhere', () => {
  const old = { text: 'Old', project: null };
  const next = { text: 'Next', project: null, id: 'next' };
  saveWaiting([]);
  saveWaiting([old, next], [old]);
  assert.deepEqual(readWaiting(), [next]);
  saveWaiting([old, next], [old]);
  assert.deepEqual(readWaiting(), [next]);
  saveWaiting([]);
});

test('an interrupted start saved on pagehide clears when confirmed, even with no completed files', () => {
  const start = interruptedStart('first', 'Compare', { files: startFiles([]) });
  const other = { id: 'second', text: 'Compare', project: null };
  saveWaiting([start, other]);
  saveWaiting([start], []); // React commits after the synchronous pagehide write.
  assert.deepEqual(readWaiting().map((d) => d.id), ['first', 'second']);
  saveWaiting(notStarted([start], (id) => id === 'first'), [start]);
  assert.deepEqual(readWaiting(), [other]);
  saveWaiting([]);
});

test('taking one refusal leaves an identical second refusal and drafts from other tabs', () => {
  const failed = { text: 'Check totals', project: 'Reports', folder: '~/reports', error: 'Offline' };
  const other = { text: 'Check totals', project: 'Reports', folder: '~/archive' };
  saveWaiting([failed, { ...failed }, other]);
  saveWaiting([], [failed]);
  assert.deepEqual(readWaiting(), [{ text: failed.text, project: failed.project, folder: failed.folder }, other]);
  saveWaiting([]);
});

test('two simultaneous starts survive even if neither tab sees the other write', (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const cells: Record<string, string> = {};
  let visible = false;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: Object.defineProperties(cells, {
    getItem: { value: (k: string) => visible ? cells[k] ?? null : null },
    setItem: { value: (k: string, v: string) => { cells[k] = v; } },
    removeItem: { value: (k: string) => { delete cells[k]; } },
  }) });
  const a = { id: 'one', text: 'Check', project: null };
  const b = { ...a, id: 'two' };
  saveWaiting([a], []);
  saveWaiting([b], []);
  visible = true;
  assert.deepEqual(readWaiting(), [a, b]);
});

test('taking a draft from the old list keeps other old drafts and new starts', () => {
  const a = { text: 'Old', project: null };
  const b = { ...a, text: 'Another' };
  write('new-draft:waiting', JSON.stringify([a, b]));
  const before = readWaiting();
  const next = { ...a, id: 'retry' };
  saveWaiting([next], []);
  saveWaiting(before.slice(1), before);
  assert.deepEqual(readWaiting(), [b, next]);
  saveWaiting([]);
});
