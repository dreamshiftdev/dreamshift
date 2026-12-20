import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEY_RE, getPublished, listPublished, pageUrl, publishBase, publishPage, unpublish, unpublishTask } from './publish.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'td-publish-'));

test('one link per task and title; a changed page adds a version, the same page does not', () => {
  const dir = tmp();
  const a = publishPage(dir, { task: 't1', owner: 'alice', title: 'Designs', html: '<p>1</p>', event: 'e1' }, 1);
  assert.match(a.page.key, KEY_RE);
  assert.equal(a.version.n, 1);
  assert.equal(a.added, true);
  const same = publishPage(dir, { task: 't1', title: 'Designs', html: '<p>1</p>', event: 'e2' }, 2);
  assert.equal(same.added, false);
  assert.equal(same.version.n, 1);
  const b = publishPage(dir, { task: 't1', title: 'Designs', html: '<p>2</p>', event: 'e3' }, 3);
  assert.equal(b.page.key, a.page.key);
  assert.equal(b.version.n, 2);
  assert.equal(fs.readFileSync(path.join(dir, a.page.key, 'v2.html'), 'utf8'), '<p>2</p>');
  const other = publishPage(dir, { task: 't1', title: 'Chart', html: '<p>c</p>', event: 'e4' }, 4);
  assert.notEqual(other.page.key, a.page.key);
  assert.deepEqual(listPublished(dir, 't1').map((p) => p.title), ['Chart', 'Designs']);
  assert.equal(getPublished(dir, a.page.key)?.versions.length, 2);
});

test('unpublish deletes every version; deleting a task unpublishes its pages', () => {
  const dir = tmp();
  const a = publishPage(dir, { task: 't1', title: 'A', html: 'a', event: 'e' });
  publishPage(dir, { task: 't2', title: 'B', html: 'b', event: 'e' });
  assert.equal(unpublish(dir, a.page.key), true);
  assert.equal(fs.existsSync(path.join(dir, a.page.key)), false);
  assert.equal(unpublish(dir, a.page.key), false);
  assert.equal(unpublish(dir, '../etc'), false);
  assert.equal(unpublishTask(dir, 't2'), 1);
  assert.deepEqual(listPublished(dir), []);
});

test('the public base is an https origin only', () => {
  assert.equal(publishBase({ TASKDESK_PUBLISH_URL: 'https://203-0-113-5.sslip.io:8443/' }), 'https://203-0-113-5.sslip.io:8443');
  assert.equal(publishBase({ TASKDESK_PUBLISH_URL: 'http://x.example.com' }), null);
  assert.equal(publishBase({ TASKDESK_PUBLISH_URL: 'https://x.example.com/path' }), null);
  assert.equal(publishBase({}), null);
  assert.equal(pageUrl('https://x.example.com', 'K'), 'https://x.example.com/p/K/');
  assert.equal(pageUrl('https://x.example.com', 'K', 3), 'https://x.example.com/p/K/v3');
});

test('file links stay separate from widgets and other files, and survive title changes', () => {
  const dir = tmp();
  try {
    const page = { task: 't', title: 'Plan', html: 'first', event: 'file:a' };
    const a = publishPage(dir, page);
    const b = publishPage(dir, { ...page, event: 'file:b' });
    const widget = publishPage(dir, { ...page, event: 'widget' });
    assert.equal(new Set([a.page.key, b.page.key, widget.page.key]).size, 3);
    const next = publishPage(dir, { ...page, title: 'Updated', html: 'second' });
    assert.equal(next.page.key, a.page.key);
    assert.equal(next.version.n, 2);
    assert.equal(next.page.title, 'Updated');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
