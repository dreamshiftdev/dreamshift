// ACP agents with several people on the machine: every start goes through the run-as wrapper (also when the mode says
// computer, fail closed), each person's learned models and options stay in their own file, and a status check starts
// an agent as a person only once they use it (acpprobe.ts).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpprobe-'));
const data = path.join(dir, 'data');
const homes = path.join(dir, 'home');
fs.mkdirSync(data, { recursive: true });
for (const u of ['td-sam', 'td-kim']) fs.mkdirSync(path.join(homes, u), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PEOPLE_HOME = homes;
delete process.env.TASKDESK_MODE;
// sudo runs the command; the fake wrapper prints what it was asked to run.
fs.writeFileSync(path.join(dir, 'sudo'), '#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n', { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'taskdesk-as'), '#!/bin/bash\necho "wrapper $*"\n', { mode: 0o755 });
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam'), person('kim')] }));

const { acpRun, learnedAll, mayProbe, openAgent, remember } = await import('./acpprobe.ts');
const { agentSpec } = await import('./acpagents.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const spec = agentSpec('opencode')!;
const session = { configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'big', options: [{ value: 'big', name: 'Sam plan model' }] }] };

test('several people: the agent starts only through the wrapper, in its own mode, as the person', async () => {
  const r = await acpRun(spec, 'sam', ['--version']);
  assert.match(r.out, /^wrapper /);
  assert.match(r.out, /\bacp-opencode\b/);
  assert.match(r.out, /\btd-sam\b/);
  // Nobody to run as: refused, never started as the service's user.
  const none = await acpRun(spec, null, ['--version']);
  assert.equal(none.ok, false);
});

test('learned models and options are per person: Kim never sees what Sam\'s sign-in offers', () => {
  remember(spec, session, '', 'sam');
  assert.deepEqual(learnedAll('sam').opencode.models, [{ id: 'big', label: 'Sam plan model' }]);
  assert.equal(learnedAll('kim').opencode, undefined);
  assert.ok(fs.existsSync(path.join(data, 'acp-options', 'sam.json')));
  assert.ok(!fs.existsSync(path.join(data, 'acp-options', 'kim.json')));
  assert.equal(fs.statSync(path.join(data, 'acp-options', 'sam.json')).mode & 0o077, 0);
  // A name that is no plain id never becomes a path.
  remember(spec, session, '', '../x');
  assert.ok(!fs.existsSync(path.join(data, 'x.json')));
});

test('a status check starts the agent only for people who use it', () => {
  // Sam ran it before (learned); Kim never: no process as Kim until Kim signs in or adds it.
  assert.equal(mayProbe(spec, 'sam'), true);
  assert.equal(mayProbe(spec, 'kim'), false);
  openAgent('opencode', 'kim');
  assert.equal(mayProbe(spec, 'kim'), true);
  assert.equal(mayProbe(agentSpec('gemini')!, 'kim'), false);
});

test('a status check keeps output that arrives just after the process exits', async () => {
  const wrapper = path.join(dir, 'taskdesk-as');
  const original = fs.readFileSync(wrapper, 'utf8');
  // The process can exit before its inherited stdout closes and the last output reaches the parent.
  fs.writeFileSync(wrapper, '#!/bin/bash\n(sleep 0.05; echo "wrapper $*") &\n', { mode: 0o755 });
  try {
    const r = await acpRun(spec, 'sam', ['--version']);
    assert.equal(r.ok, true);
    assert.match(r.out, /^wrapper /);
    assert.match(r.out, /--version/);
  } finally {
    fs.writeFileSync(wrapper, original, { mode: 0o755 });
  }
});

test('a status check does not wait for a background child that holds stdout open', async () => {
  const wrapper = path.join(dir, 'taskdesk-as');
  const original = fs.readFileSync(wrapper, 'utf8');
  const pidFile = path.join(dir, 'background.pid');
  // The wrapper has its answer and exits, but its background child inherits stdout and keeps it open.
  fs.writeFileSync(wrapper, `#!/bin/bash\necho "wrapper $*"\nsleep 30 &\necho $! > ${JSON.stringify(pidFile)}\n`, { mode: 0o755 });
  try {
    const started = Date.now();
    const r = await acpRun(spec, 'sam', ['--version'], 5000);
    assert.equal(r.ok, true);
    assert.match(r.out, /^wrapper /);
    assert.ok(Date.now() - started < 2000, 'the short drain ends before the status timeout');
  } finally {
    if (fs.existsSync(pidFile)) try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch {}
    fs.writeFileSync(wrapper, original, { mode: 0o755 });
  }
});

test('a normal drain past the status timeout is not marked as a timeout', async () => {
  const wrapper = path.join(dir, 'taskdesk-as');
  const original = fs.readFileSync(wrapper, 'utf8');
  const pidFile = path.join(dir, 'drain-timeout.pid');
  // Exit just before the timeout; the inherited pipe stays open past it for the normal drain.
  fs.writeFileSync(wrapper, `#!/bin/bash\necho "not signed in"\nsleep 30 &\necho $! > ${JSON.stringify(pidFile)}\nsleep 0.9\nexit 1\n`, { mode: 0o755 });
  try {
    const r = await acpRun(spec, 'sam', ['--version'], 1000);
    assert.equal(r.code, 1);
    assert.equal(r.timedOut, false);
    assert.match(r.out, /not signed in/);
  } finally {
    if (fs.existsSync(pidFile)) try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch {}
    fs.writeFileSync(wrapper, original, { mode: 0o755 });
  }
});
