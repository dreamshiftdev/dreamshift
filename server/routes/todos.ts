// The person's to-do list (server/todos.ts): the issues they do themselves, and the groups. The to-dos of done cards
// are issues too; their card ticks them as well (`POST /api/tasks/:id/todo`, which also takes due, remind, group, text).
//   GET    /api/todos[?cards=1]       { todos, groups }; with cards=1 also the done cards' to-dos (older phone apps
//                                    read those from the tasks' `openTodos`, so they are left out by default)
//   POST   /api/todos                 { text, notes?, group?, due?, remind?, taskId? } → the to-do
//   POST   /api/todos/:id             the fields to change (also done: true|false) → the to-do
//   DELETE /api/todos/:id
//   POST   /api/todos/groups          { name } → the group (an existing one of that name, if there is one)
//   POST   /api/todos/groups/:id      { name?, color? }
//   DELETE /api/todos/groups/:id      its to-dos stay, without a group
import type { Router } from './router.ts';
import { json, jsonCached, readBody, route } from './router.ts';
import { getSettings } from '../settings.ts';
import { getPerson } from '../people.ts';
import { agentTodoRefusal, findIssue, meOf } from '../issues.ts';
import { addGroup, addTodo, listTodos, removeGroup, removeTodo, updateGroup, updateTodo } from '../todos.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'todos') return false;
    const person = ctx.person;
    const agent = ctx.actor.kind === 'agent' || !!ctx.via;
    // agentTodos: off is per person. Check the caller's own setting first, then the person whose to-do the call would
    // change (a teammate reached through a shared group, or an assignee named in the body).
    if (method !== 'GET' && agent && getSettings(person).agentTodos === 'off') return json(res, 403, { error: 'This person turned off agent edits of their to-dos (Settings › To-dos › AI agents).' });
    const offFor = (id: string) => {
      if (id === 'me') return getSettings(null).agentTodos === 'off';
      if (!getPerson(id)) return false;
      return getSettings(id).agentTodos === 'off';
    };
    const refused = (before: { assignee: string | null } | undefined, b: Record<string, unknown> | undefined) =>
      agent ? agentTodoRefusal(meOf(person), before, b, offFor) : null;
    try {
      if (parts.length === 2) {
        // With an ETag (router.ts jsonCached): the phones read it with every list poll and mostly get a 304.
        if (method === 'GET') return jsonCached(req, res, listTodos(person, { cards: url.searchParams.get('cards') === '1' }));
        if (method === 'POST') {
          const b = (await readBody(req)) as Record<string, unknown>;
          const no = refused(undefined, b);
          if (no) return json(res, 403, { error: no });
          return json(res, 200, addTodo(person, b));
        }
      }
      if (parts[2] === 'groups') {
        if (parts.length === 3 && method === 'POST') return json(res, 200, addGroup(person, (await readBody(req)).name));
        if (parts.length === 4 && method === 'POST') return json(res, 200, updateGroup(person, parts[3], await readBody(req)));
        if (parts.length === 4 && method === 'DELETE') {
          removeGroup(person, parts[3]);
          return json(res, 200, { ok: true });
        }
      } else if (parts.length === 3) {
        const before = findIssue(person, parts[2]);
        if (method === 'POST' || method === 'PATCH') {
          const b = (await readBody(req)) as Record<string, unknown>;
          const no = refused(before, b);
          if (no) return json(res, 403, { error: no });
          return json(res, 200, updateTodo(person, parts[2], b));
        }
        if (method === 'DELETE') {
          const no = refused(before, undefined);
          if (no) return json(res, 403, { error: no });
          removeTodo(person, parts[2]);
          return json(res, 200, { ok: true });
        }
      }
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    return json(res, 404, { error: 'Not found' });
  });
}
