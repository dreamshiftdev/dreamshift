import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORBID_ATTR, FORBID_TAGS, keptClasses, keptInput, markdownHtml } from './mdclean.ts';

test('a message keeps a code block\'s language and the chat\'s own chips, no other class name', () => {
  assert.equal(keptClasses('language-bash'), 'language-bash');
  assert.equal(keptClasses('language-c++'), 'language-c++');
  assert.equal(keptClasses('img-ref pick-ref'), 'img-ref pick-ref');
  assert.equal(keptClasses('pick-ico'), 'pick-ico');
  // The app's own class names: an overlay over the whole window, a dialog, the sidebar.
  for (const c of ['lightbox', 'modal', 'side', 'chat-foot', 'md', 'language-', 'img-ref-x']) assert.equal(keptClasses(c), '', c);
  assert.equal(keptClasses('  lightbox   language-sh\tside '), 'language-sh');
  assert.equal(keptClasses(''), '');
});

test('of the form controls only a task list\'s check box stays', () => {
  assert.equal(keptInput('checkbox'), true);
  assert.equal(keptInput('CHECKBOX'), true);
  for (const t of ['password', 'text', 'submit', 'image', 'hidden', '', null]) assert.equal(keptInput(t), false, String(t));
});

test('styles and forms are on the lists md.tsx hands to the sanitizer', () => {
  for (const a of ['style', 'overflow', 'transform', 'role']) assert.ok(FORBID_ATTR.includes(a), a);
  for (const tag of ['style', 'form', 'button', 'textarea', 'select', 'dialog']) assert.ok(FORBID_TAGS.includes(tag), tag);
});

test('a tag that is not formatting shows as text and takes nothing after it along (#7808)', () => {
  for (const [text, html] of [
    ['Why does the <title> tag show **twice**?', '<p>Why does the &lt;title&gt; tag show <strong>twice</strong>?</p>'],
    // At the start of a line, where Markdown would take the rest of the text as one block of HTML.
    ['<script> is old.\n\nRemove **it**', '<p>&lt;script&gt; is old.</p>\n<p>Remove <strong>it</strong></p>'],
    ['`Array<string>` or Array<string>', '<p><code>Array&lt;string&gt;</code> or Array&lt;string&gt;</p>'],
    // Formatting stays, but only as a pair: a lone <details> would fold the rest of the message away.
    ['<details>\n<summary>Log</summary>\n\nPress <kbd>K</kbd><br>twice\n\n</details>', '<details>\n<summary>Log</summary><p>Press <kbd>K</kbd><br>twice</p>\n</details>'],
    ['The <details> and <img> tags', '<p>The &lt;details&gt; and &lt;img&gt; tags</p>'],
    ['End <details> with `</details>`', '<p>End &lt;details&gt; with <code>&lt;/details&gt;</code></p>'],
    ['<div>\n<title>a</title> <b>b</b>\n</div>', '<div>\n&lt;title&gt;a&lt;/title&gt; <b>b</b>\n</div>'],
    // The chat's own strikethrough rule (strike.ts) holds here too.
    ['A <title> in 3~5 days, 10~20 dollars, ~~old~~', '<p>A &lt;title&gt; in 3~5 days, 10~20 dollars, <del>old</del></p>'],
  ]) assert.equal(markdownHtml(text).trim(), html, text);
});
