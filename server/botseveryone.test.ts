// GET /api/bots?all=1 (botscope.ts everyoneQuery): an admin's own click sees every person's Bots; an agent asking for
// it gets 403, never another person's Bots, their goals, budgets or spend (#7270).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { everyoneQuery } from './botscope.ts';
import type { Ctx } from './ctx.ts';

const person = (id: string): Ctx => ({ person: id, actor: { kind: 'person', person: id } });
const agent = (id: string): Ctx => ({ person: id, actor: { kind: 'agent', taskId: 't1', person: id } });

test('?all=1 is a person\'s own click', () => {
  assert.equal(everyoneQuery(person('ann'), '1', true), 'all', 'an admin person');
  assert.equal(everyoneQuery(person('ann'), '1', false), 'own', 'a person who is not an admin');
  assert.equal(everyoneQuery({ person: null, actor: { kind: 'system' } }, '1', true), 'all', 'single-user Dreamshift');
});

test('an agent or a proxied request asking for ?all=1 is refused', () => {
  assert.equal(everyoneQuery(agent('ann'), '1', true), 'refuse', 'the task agent of an admin');
  assert.equal(everyoneQuery({ ...person('ann'), via: 't1' }, '1', true), 'refuse', 'a request made through a task');
  assert.equal(everyoneQuery({ person: null, actor: { kind: 'system' }, via: 't1' }, '1', true), 'refuse', 'a local agent');
});

test('without ?all=1 nothing changes', () => {
  assert.equal(everyoneQuery(agent('ann'), null, true), 'own');
  assert.equal(everyoneQuery(person('ann'), '0', true), 'own');
  assert.equal(everyoneQuery({ person: null, actor: { kind: 'system' } }, null, true), 'own');
});
