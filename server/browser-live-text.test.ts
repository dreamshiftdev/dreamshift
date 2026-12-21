// Server browser live view (browser.ts LiveView): page dialog and viewer text stay whole at their cuts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-browser-live-'));
const { LiveView } = await import('./browser.ts');

test('live view dialogs keep long page and viewer text whole at 2,000 characters', () => {
  const calls: unknown[][] = [];
  const view: any = Object.assign(Object.create(LiveView.prototype), {
    cdp: { call: (...args: unknown[]) => { calls.push(args); return Promise.resolve({}); } },
    dialogWaiters: new Set(),
    watching: () => true,
    agentAnswers: () => true,
    pushState: () => {},
    quietLeave: null,
    dialog: null,
  });
  const long = (ch: string) => `${ch.repeat(1999)}\u{1F600}tail`;
  view.openDialog('s1', { type: 'prompt', message: long('m'), defaultPrompt: long('d'), url: 'https://example.com' });
  assert.equal(view.dialog.message, 'm'.repeat(1999));
  assert.equal(view.dialog.defaultPrompt, 'd'.repeat(1999));
  view.dialog = { id: 'd1', session: 's1', type: 'prompt', message: '', url: 'https://example.com', defaultPrompt: '' };
  view.agentAnswers = () => false;
  view.answerDialog(true, long('t'), 'd1');
  assert.equal((calls.at(-1)?.[1] as { promptText?: string })?.promptText, 't'.repeat(1999));
});
