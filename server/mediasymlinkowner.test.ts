// A person's media roots must stay inside their own home: pointing ~/.taskdesk (a symlink/junction parent) at another
// person's data folder used to make realRoots resolve both to the same path, so fileOwner attributed the other person's
// uploads to whoever came first in people.json and mayView let them read it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mediasym-'));
const people = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mediasym-home-'));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_PEOPLE_HOME = people;
const person = (id: string, name: string) => ({
  id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false,
  git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));

const { reloadPeople } = await import('./people.ts');
reloadPeople();
const { fileOwner, mayView, mediaProblem } = await import('./routes/media.ts');

test('a symlinked data folder cannot re-attribute another person\'s upload to the attacker', () => {
  const bobHome = path.join(people, 'td-bob');
  const annHome = path.join(people, 'td-ann');
  fs.mkdirSync(path.join(bobHome, '.taskdesk', 'uploads'), { recursive: true });
  fs.mkdirSync(annHome, { recursive: true });
  const secret = path.join(bobHome, '.taskdesk', 'uploads', 'secret.png');
  fs.writeFileSync(secret, 'png');
  const realSecret = fs.realpathSync(secret);
  fs.symlinkSync(path.join(bobHome, '.taskdesk'), path.join(annHome, '.taskdesk'), process.platform === 'win32' ? 'junction' : 'dir');

  assert.equal(fileOwner(realSecret), 'bob', 'the upload belongs to Bob, not the first matching root (Ann)');
  const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
  const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
  assert.equal(mayView(ann, { file: realSecret }), false, 'Ann cannot read Bob\'s upload through her link');
  assert.equal(mayView(bob, { file: realSecret }), true, 'Bob still sees his own upload');
  assert.equal(mediaProblem(realSecret), null, 'the file is still a valid media file of Bob\'s home');
});
