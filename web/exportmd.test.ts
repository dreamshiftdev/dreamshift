import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateHeaderValue } from 'node:http';
import { test } from 'node:test';
import type { ChatEvent } from './api.ts';
import { eventsToMarkdown, exportDisposition, exportFileName } from './exportmd.ts';

let n = 0;
const ev = (e: Record<string, unknown>): ChatEvent => ({ id: String(e.id ?? ++n), at: 1000, ...e }) as unknown as ChatEvent;

test('every case of exportname.cases.json (the phones run them too)', () => {
  const file = JSON.parse(readFileSync(new URL('./exportname.cases.json', import.meta.url), 'utf8'));
  assert.ok(file.cases.length > 10);
  for (const c of file.cases) assert.equal(exportFileName(c.title), c.name, c.title);
});

test('the download header is plain ASCII for Node, with the real name in filename*', () => {
  assert.equal(exportDisposition('Fix login'), `attachment; filename="fix-login.md"; filename*=UTF-8''fix-login.md`);
  const russian = exportDisposition('Исправить вход');
  assert.equal(russian, `attachment; filename="task.md"; filename*=UTF-8''%D0%B8%D1%81%D0%BF%D1%80%D0%B0%D0%B2%D0%B8%D1%82%D1%8C-%D0%B2%D1%85%D0%BE%D0%B4.md`);
  assert.equal(decodeURIComponent(/filename\*=UTF-8''(.+)$/.exec(russian)![1]), 'исправить-вход.md');
  for (const title of ['Исправить вход', 'ログインの修正', '𠮷'.repeat(70), '...']) assert.doesNotThrow(() => validateHeaderValue('content-disposition', exportDisposition(title)));
});

test('the chat as Markdown: what the chat shows, without tools, rewound events or pick messages', () => {
  assert.equal(exportFileName('  Über: API / v2!  '), 'über-api-v2.md');
  assert.equal(exportFileName('...'), 'task.md');
  const events = [
    ev({ kind: 'user', by: 'person', person: 'u1', mode: 'continue', text: 'Why does login loop?\n\nAttached files (open them with the Read tool):\n- /tmp/shot.png (image #1)' }),
    ev({ kind: 'assistant', text: 'Let me check.' }),
    ev({ kind: 'tool', name: 'Bash', summary: 'env', input: '{"command":"echo $SECRET"}', result: 'key' }),
    ev({ kind: 'user', by: 'orchestrator', mode: 'continue', text: 'Go on' }),
    ev({ kind: 'assistant', text: 'The cookie domain did not match.' }),
    ev({ kind: 'user', by: 'person', mode: 'continue', text: 'Wrong turn', hidden: 'rewound' }),
    ev({ id: 'a1', kind: 'ask', question: 'Which fix?', options: [{ label: 'Domain', reply: 'Use the domain fix', description: 'Small' }, { label: 'Proxy', reply: 'Proxy' }], links: [], commands: [], answered: true }),
    ev({ kind: 'user', by: 'person', mode: 'continue', text: 'Use the domain fix\n\nKeep it small.' }),
    ev({ kind: 'done', summary: 'Fixed the cookie domain.', links: [], todos: [{ text: 'Check staging', done: false }] }),
  ];
  const md = eventsToMarkdown({ title: 'Fix login', cwd: '/srv/app', incognito: false }, events, { personName: (id) => (id === 'u1' ? 'Alice' : id) });
  assert.equal(
    md,
    [
      '# Fix login',
      '',
      'Folder: `/srv/app`',
      '',
      '## Alice',
      '',
      'Why does login loop?',
      '',
      'Attached: `/tmp/shot.png`',
      '',
      '## Agent',
      '',
      'Let me check.',
      '',
      'The cookie domain did not match.',
      '',
      '## Question',
      '',
      'Which fix?',
      '',
      '- [x] **Domain** — Small',
      '- [ ] Proxy',
      '',
      '> Keep it small.',
      '',
      '## Done',
      '',
      'Fixed the cookie domain.',
      '',
      '- [ ] Check staging',
      '',
    ].join('\n'),
  );
  // An incognito task's folder (its box) stays out.
  assert.ok(!eventsToMarkdown({ title: 'x', cwd: '/home/user', incognito: true }, []).includes('Folder:'));
});
