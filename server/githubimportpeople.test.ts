// GitHub import on a shared server: an issue GitHub assigns to a teammate's login is that teammate's to-do, also when
// nobody looked up the teammate's login since the service started.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ghpeople-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');

// sudo runs the wrapper; the wrapper runs `bash -c …` with a gh that answers as the Linux user it was given.
fs.writeFileSync(path.join(dir, 'sudo'), '#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n', { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'taskdesk-as'), `#!/bin/bash\nexport GH_AS="$2" PATH='${dir}/bin':"$PATH"\nwhile [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done\nshift\nexec /bin/bash "$@"\n`, { mode: 0o755 });
const issue = { number: 7, title: 'Fix the login page', body: null, state: 'open', reason: null, labels: [], assignees: ['bob-gh'], due: null, url: 'https://github.com/acme/app/issues/7', created: '2026-12-01T10:00:00Z' };
fs.writeFileSync(path.join(dir, 'bin', 'gh'), `#!/bin/bash\ncase "$*" in\n  *"api user"*) echo "\${GH_AS#td-}-gh" ;;\n  *repos/acme/app/issues*) echo '${JSON.stringify(issue)}' ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');

const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann'), person('bob')] }));
for (const u of ['td-ann', 'td-bob']) fs.mkdirSync(path.join(dir, 'home', u), { recursive: true });

const { importGithub } = await import('./issueimport.ts');
const { listIssues } = await import('./issues.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("Ann imports acme/app: the issue GitHub assigns to Bob's login is Bob's to-do", async () => {
  await importGithub('ann', ['acme/app']);
  const todo = listIssues('ann').issues.find((i) => i.ext?.github === 'acme/app#7');
  assert.equal(todo?.assignee, 'bob');
  assert.equal(todo?.status, 'todo');
});
