// A one-person service's own OPENAI_API_KEY with Codex: the Codex CLI reads no OPENAI_API_KEY, so without a saved key
// and without a sign-in of its own it goes to Codex like a saved key. Watches what runner.ts hands the Codex SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Codex } from '@openai/codex-sdk';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-servicekey-'));
const data = path.join(dir, 'data');
const codexHome = path.join(dir, 'codex');
for (const d of [data, codexHome]) fs.mkdirSync(d);
delete process.env.TASKDESK_MODE;
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.CODEX_HOME = codexHome;
process.env.TASKDESK_KIT_SECRETS = 'file'; // never the Keychain of the computer that runs the tests
process.env.OPENAI_API_KEY = 'sk-test-service';
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] }]));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const { askProviderOnce } = await import('./runner.ts');

/** What one Codex call is started with: the API key (the SDK sets it as CODEX_API_KEY, the variable Codex reads) and
 *  the CLI's env. */
async function oneCall(t: import('node:test').TestContext) {
  let options: { apiKey?: string; env?: Record<string, string> } = {};
  t.mock.method(Codex.prototype, 'startThread', function (this: { options: typeof options }) {
    options = this.options;
    return { run: async () => ({ finalResponse: 'ok', items: [], usage: null }) };
  });
  assert.equal(await askProviderOnce('codex', '', 'system', 'prompt', null), 'ok');
  return options;
}

test("the service's OPENAI_API_KEY reaches Codex when there is no saved key and no sign-in", async (t) => {
  assert.equal((await oneCall(t)).apiKey, 'sk-test-service');
});

// A custom model provider in the person's own config.toml reads it by name (env_key).
test('it also stays in the env of Codex as OPENAI_API_KEY', async (t) => {
  assert.equal((await oneCall(t)).env?.OPENAI_API_KEY, 'sk-test-service');
});

test("a Codex sign-in stays in use next to the service's OPENAI_API_KEY", async (t) => {
  const login = path.join(codexHome, 'auth.json');
  fs.writeFileSync(login, JSON.stringify({ tokens: {} }));
  t.after(() => fs.rmSync(login));
  assert.equal((await oneCall(t)).apiKey, undefined);
});

test('a config that keeps the sign-in in the keyring counts as signed in', async (t) => {
  const config = path.join(codexHome, 'config.toml');
  fs.writeFileSync(config, 'cli_auth_credentials_store = "keyring"\n');
  t.after(() => fs.rmSync(config));
  assert.equal((await oneCall(t)).apiKey, undefined);
});
