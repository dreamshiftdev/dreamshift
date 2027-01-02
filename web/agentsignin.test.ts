import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentSignIn, agentTerm, opensAtOnce, signInPage, staysOpen } from './agentsignin.ts';

// Output of the real CLIs (deploy/acp-agents.json), codes changed.
const CASES: [agent: string, output: string, url: string][] = [
  ['grok-build', 'To sign in, open this URL in your browser:\r\n  https://accounts.x.ai/oauth2/device?user_code=AAAA-1111\r\n', 'https://accounts.x.ai/oauth2/device?user_code=AAAA-1111'],
  ['cursor', "If your browser didn't open, use this link:\r\nhttps://cursor.com/loginDeepControl?challenge=x&uuid=y&mode=login\r\n", 'https://cursor.com/loginDeepControl?challenge=x&uuid=y&mode=login'],
  ['devin', 'Visit \x1b]8;;https://app.devin.ai/auth/cli/continue?state=x\x1b\\https://app.devin.ai/auth/cli/continue?state=x\x1b]8;;\x1b\\ to sign in, then copy the code and paste it below.\r\n', 'https://app.devin.ai/auth/cli/continue?state=x'],
  ['kiro', 'Open this URL: https://view.awsapps.com/start/#/device?user_code=AAAA-BBBB\r\n', 'https://view.awsapps.com/start/#/device?user_code=AAAA-BBBB'],
  ['kiro', 'Open this URL: https://app.kiro.dev/account/device?user_code=AAAA-BBBB&login_provider=Google\r\n', 'https://app.kiro.dev/account/device?user_code=AAAA-BBBB&login_provider=Google'],
  ['opencode', '●  https://opencode.ai/console/device?user_code=AAAA-BBBB&client_id=opencode-cli\r\n', 'https://opencode.ai/console/device?user_code=AAAA-BBBB&client_id=opencode-cli'],
  ['github-copilot-cli', ' Enter one-time code: 1A2B-3C4D at https://github.com/login/device\r\n', 'https://github.com/login/device'],
  ['gemini', 'See https://geminicli.com/docs/resources/tos-privacy/\r\nPlease visit:\r\nhttps://accounts.google.com/o/oauth2/v2/auth?state=x\r\n', 'https://accounts.google.com/o/oauth2/v2/auth?state=x'],
  ['qwen-code', '│ https://chat.qwen.ai/authorize?user_code=AAAA-BBBB&client=cli │\r\n', 'https://chat.qwen.ai/authorize?user_code=AAAA-BBBB&client=cli'],
];

test('each agent: its sign-in page, and only once the whole line is there', () => {
  for (const [agent, output, url] of CASES) {
    assert.equal(agentSignIn(agent, output)?.url, url, agent);
    for (let i = 1; i < output.length; i++) {
      const s = agentSignIn(agent, output.slice(0, i));
      assert.ok(!s || s.url === url, `${agent}: a cut link at ${i}: ${s?.url}`);
    }
  }
});

test('other links never open: terms, docs, a typed start address, another host, another agent, localhost returns', () => {
  const none = (agent: string, out: string) => assert.equal(agentSignIn(agent, out + '\r\n'), null, `${agent}: ${out}`);
  none('gemini', 'https://geminicli.com/docs/resources/tos-privacy/');
  none('qwen-code', 'https://qwenlm.github.io/qwen-code-docs/en/users/support/tos-privacy/');
  none('qwen-code', '│ https://chat.qwen.ai/authorize?user_code=AAAA-B │');
  none('kiro', '✔ Enter your work email or start URL · https://demo.awsapps.com/start');
  none('kiro', 'https://evilawsapps.com/start/#/device?user_code=AAAA-BBBB');
  none('github-copilot-cli', 'https://github.com/features/copilot');
  none('cursor', 'https://cursor.com.example.org/loginDeepControl');
  none('cursor', 'http://cursor.com/loginDeepControl');
  none('goose', 'https://openrouter.ai/auth?callback_url=http%3A%2F%2Flocalhost%3A3000');
  none('grok-build', 'https://github.com/login/device');
  assert.equal(agentSignIn(undefined, 'https://github.com/login/device\n'), null);
});

test('a tab is reserved only for an agent that prints its link at once; its own chat needs fresh checks', () => {
  assert.deepEqual(['grok-build', 'cursor', 'devin', 'kiro', 'opencode', 'goose'].map(opensAtOnce), [true, true, true, false, false, false]);
  assert.deepEqual(['gemini', 'github-copilot-cli', 'qwen-code', 'kiro', 'grok-build'].map(staysOpen), [true, true, true, false, false]);
});

test('a sign-in opens its page once; ended before that, its blank tab closes', () => {
  const g = globalThis as Record<string, unknown>;
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const tabs: { closed: boolean; location: { href: string }; close: () => void }[] = [];
  const opened: string[] = [];
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Chrome' }, configurable: true });
  g.window = {
    open: (url: string) => {
      opened.push(url);
      const tab = { closed: false, location: { href: url }, close: () => void (tab.closed = true) };
      tabs.push(tab);
      return tab;
    },
  };
  try {
    const grok = signInPage('grok-build');
    grok.see(CASES[0][1]);
    grok.see(CASES[0][1]);
    grok.close();
    assert.deepEqual([tabs.length, tabs[0].location.href, tabs[0].closed], [1, CASES[0][2], false]);
    const stopped = signInPage('cursor');
    stopped.close();
    stopped.see(CASES[1][1]);
    assert.equal(tabs[1].closed, true);
    // Asks first: no blank tab, the page opens from the output.
    const kiro = signInPage('kiro');
    assert.equal(tabs.length, 2);
    kiro.see(CASES[3][1]);
    assert.equal(opened[2], CASES[3][2]);
    const acp = (agent: string, ready = false) => ({ id: agent, kind: 'acp', agent, ready });
    assert.equal(agentTerm(acp('gemini'), true).watch, 'gemini');
    assert.equal(agentTerm(acp('gemini', true), true).watch, undefined);
    assert.deepEqual(agentTerm(acp('gemini'), false), {});
    assert.deepEqual(agentTerm({ id: 'codex', kind: 'codex', ready: false }, true), {});
  } finally {
    delete g.window;
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
  }
});
