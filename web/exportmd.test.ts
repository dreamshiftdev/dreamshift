import assert from 'node:assert/strict';
import { validateHeaderValue } from 'node:http';
import { test } from 'node:test';
import { marked } from 'marked';
import type { ChatEvent } from './api.ts';
import { eventsToMarkdown, exportDisposition, exportFileName } from './exportmd.ts';

let n = 0;
const ev = (e: Record<string, unknown>): ChatEvent => ({ id: String(e.id ?? ++n), at: 1000, ...e }) as unknown as ChatEvent;

test('a title in another script keeps its letters in the download name', () => {
  const header = exportDisposition('Исправить вход');
  assert.doesNotThrow(() => validateHeaderValue('content-disposition', header));
  assert.equal(decodeURIComponent(/filename\*=UTF-8''(.+)$/.exec(header)![1]), 'исправить-вход.md');
});

test('chat export preserves code blocks at the start of a message', () => {
  const md = eventsToMarkdown({ title: 'Run checks', cwd: '' }, [
    ev({ kind: 'user', by: 'person', mode: 'continue', text: '\tpnpm install' }),
    ev({ kind: 'assistant', text: '    npm ci\n    npm test' }),
  ]);
  const html = marked.parse(md, { async: false });
  assert.match(html, /<pre><code>npm ci\nnpm test\n<\/code><\/pre>/);
  assert.match(html, /<pre><code>pnpm install\n<\/code><\/pre>/);
});

test('chat export keeps citations and skips whitespace-only messages', () => {
  const md = eventsToMarkdown({ title: 'Run checks', cwd: '' }, [
    ev({ kind: 'user', by: 'person', mode: 'continue', text: ' \t\n ' }),
    ev({ kind: 'assistant', text: '  \n\t' }),
    ev({ kind: 'assistant', text: '[On: Verify the build]\n[Replying to a message]\n> Did it pass?\n\n  Yes.' }),
  ]);
  assert.equal(md, '# Run checks\n\n## Agent\n\n*On: Verify the build*\n\n> Did it pass?\n\nYes.\n');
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
