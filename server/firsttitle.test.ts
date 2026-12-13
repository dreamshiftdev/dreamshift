import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefTitlePrompt, cleanTitle, cutLine, mayRetitle, parseBriefTitle, promptTitle } from './firsttitle.ts';
import { cutLine as webCutLine } from '../web/imagerefs.ts';

test('promptTitle: first line, cut at 80, New task when empty', () => {
  assert.equal(promptTitle('  fix the login\nmore text'), 'fix the login');
  assert.equal(promptTitle('x'.repeat(100)), `${'x'.repeat(77)}…`);
  assert.equal(promptTitle('   \n  '), 'New task');
});

test('promptTitle: the cut at 80 never splits an emoji, so the title stays valid JSON for the phones', () => {
  const prompt = `${'a'.repeat(76)}😀 and the rest of the first line`;
  const title = promptTitle(prompt);
  assert.equal(title, `${'a'.repeat(76)}…`, 'the whole emoji goes, not half of it');
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(title), 'no lone high surrogate');
  assert.ok(!JSON.stringify({ title }).includes('\\ud83d'), 'no unpaired escape in the list JSON');
  assert.equal(promptTitle(`${'a'.repeat(75)}😀${'b'.repeat(10)}`), `${'a'.repeat(75)}😀…`, 'a whole emoji before the cut stays');
  assert.ok(mayRetitle({ title, prompt }), 'still the automatic title, so the model may rename it');
});

test('cutLine: the web gives the same title as the server (web/imagerefs.ts), so mayRetitle holds for a task made in the app', () => {
  for (const line of ['short', 'x'.repeat(100), `${'a'.repeat(76)}😀tail${'z'.repeat(20)}`, `${'a'.repeat(75)}😀${'b'.repeat(10)}`, `${'é'.repeat(90)}`]) {
    for (const max of [80, 120]) assert.equal(webCutLine(line, max), cutLine(line, max), `${max}: ${line}`);
  }
  assert.equal(cutLine(`${'a'.repeat(116)}👍 more`.padEnd(130, '.'), 120), `${'a'.repeat(116)}…`, 'the repeat job\'s about, cut at 120');
});

test('promptTitle: strips [image #n] chips and attached-files blocks', () => {
  assert.equal(promptTitle('[image #1] [image #2] Zwei Bugs in Taskdesk'), 'Zwei Bugs in Taskdesk');
  assert.equal(promptTitle('[image #1] [image #2]Please make medium default'), 'Please make medium default');
  assert.equal(promptTitle('[image #1]\n\nFix the title bug\n\nAttached files (open them with the Read tool):\n- /tmp/a.png (image #1)'), 'Fix the title bug');
  assert.equal(promptTitle('Check [image\u00A0#1] for details'), 'Check for details');
  assert.equal(promptTitle('[image #1]\n\nAttached files (open them with the Read tool):\n- /tmp/a.png (image #1)'), 'New task');
  assert.equal(promptTitle('Attached files (open them with the Read tool):\n- /tmp/a.pdf'), 'New task');
});

test('parseBriefTitle: reads both lines and cleans the title', () => {
  const r = parseBriefTitle('Title: "Fix login redirect on mobile."\nSummary: Fix the redirect after login on phones.');
  assert.deepEqual(r, { title: 'Fix login redirect on mobile', brief: 'Fix the redirect after login on phones.' });
});

test('parseBriefTitle: markdown bold labels, colon outside bold, lists, German', () => {
  const r = parseBriefTitle('**Title:** Plan trip to Lisbon\n**Summary:** Plan a weekend trip to Lisbon.');
  assert.equal(r.title, 'Plan trip to Lisbon');
  assert.equal(r.brief, 'Plan a weekend trip to Lisbon.');

  const r2 = parseBriefTitle('**Title**: Fix provider modal\n**Summary**: Fix both provider wizard bugs.');
  assert.equal(r2.title, 'Fix provider modal');
  assert.equal(r2.brief, 'Fix both provider wizard bugs.');

  const r3 = parseBriefTitle('- Titel: [image #1] Titel-Bugs beheben\n- Zusammenfassung: Behebt beide Titel-Bugs.');
  assert.equal(r3.title, 'Titel-Bugs beheben');
  assert.equal(r3.brief, 'Behebt beide Titel-Bugs.');
});

test('parseBriefTitle: a bare sentence is a summary only', () => {
  assert.deepEqual(parseBriefTitle('Fix the login.'), { title: '', brief: 'Fix the login.' });
  assert.deepEqual(parseBriefTitle(''), { title: '', brief: '' });
});

test('cleanTitle: refuses empty and too long titles', () => {
  assert.equal(cleanTitle('Title:   '), '');
  assert.equal(cleanTitle('a'.repeat(61)), '');
  assert.equal(cleanTitle('Title: `Explain  task naming`'), 'Explain task naming');
});

test('mayRetitle: only while the title is the automatic one', () => {
  assert.equal(mayRetitle({ title: 'fix the login', prompt: 'fix the login\nplease' }), true);
  assert.equal(mayRetitle({ title: 'Login fix', prompt: 'fix the login\nplease' }), false);
  assert.equal(mayRetitle({ title: 'New task', prompt: '' }), true);
});

test('briefTitlePrompt names the owner and caps the text', () => {
  const p = briefTitlePrompt('Alice', 'y'.repeat(7000));
  assert.match(p, /Task as Alice wrote it/);
  assert.ok(!p.includes('y'.repeat(6001)));
  assert.match(p, /Title:/);
  assert.match(p, /Summary:/);
});

test('briefTitlePrompt: the task language by default, a fixed one when given', () => {
  assert.match(briefTitlePrompt('Alice', 'Hallo'), /language the task is written in/);
  const en = briefTitlePrompt('Alice', 'Hallo', 'English');
  assert.match(en, /Write it in English\./);
  assert.ok(!/language the task is written in/.test(en));
  assert.ok(!/English sentence/.test(briefTitlePrompt('Alice', 'Hallo')));
});
