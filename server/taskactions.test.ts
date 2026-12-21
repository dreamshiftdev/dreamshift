// Every action handler of /api/tasks/:id/<action> in routes/tasks.ts must be known to `actionOf` (what `can()` checks):
// an action `actionOf` does not map gets `act === null`, and the `if (act && …)` guard then runs no authorization at
// all. A new handler added without its `case` would be open to every teammate. `actionOf` is private and the handlers are
// an if-chain without a registry, so this reads the source, as apiroutes.test.ts does for the route modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'routes', 'tasks.ts'), 'utf8');

/** Handlers that `actionOf` does not map because they check the caller themselves. */
const EXEMPT: Record<string, string> = {
  // A card's tickbox: the handler refuses agents (`personOnly`) and, on a shared server, everyone but the task's owner
  // (`notOwner`); stricter than `can()`, since a task without an owner is refused for everyone there too.
  'card-tick': 'personOnly(ctx) and the owner check in its own handler',
};

/** The text from `start` up to (not including) the first `end` after it; fails with `what` when either is missing. */
function between(start: string, end: string, what: string): string {
  const from = src.indexOf(start);
  assert.ok(from >= 0, `routes/tasks.ts no longer has ${what} (${JSON.stringify(start)}): update this test`);
  const to = src.indexOf(end, from + start.length);
  assert.ok(to > from, `routes/tasks.ts: could not find the end of ${what} (${JSON.stringify(end)}): update this test`);
  return src.slice(from, to);
}

/** The names compared as `action === '<name>'`. Not `x.action` / `x?.action` (e.g. `goalRequest?.action === 'preview-track'`
 *  is a field of a request body, not a route action). */
const names = (text: string, pattern: RegExp) => new Set([...text.matchAll(pattern)].map((m) => m[1]));
const ACTION_IS = /(?<![\w.?])action === '([a-z0-9.-]+)'/g;

// The dispatch block of one task (`const task = getTask(parts[2])` … the module's `return false`).
const block = between("if (parts[1] === 'tasks' && parts[2]) {", '\n    return false;\n', 'the /api/tasks/:id dispatch block');
const handlers = names(block, ACTION_IS);
// `actionOf`: its `case '<name>':` labels and its `action === '<name>'` tests, up to its closing brace.
const mapper = between('function actionOf(', '\n}\n', 'actionOf');
const mapped = new Set([...names(mapper, /\bcase '([a-z0-9.-]+)'/g), ...names(mapper, ACTION_IS)]);

test('the extraction finds the task handlers and actionOf (not an empty source scan)', () => {
  assert.ok(handlers.size > 50, `only ${handlers.size} handlers found`);
  assert.ok(mapped.size > 50, `only ${mapped.size} actions found in actionOf`);
  for (const a of ['events', 'reply', 'rename', 'delete', 'terminal', 'stack-pick', 'card-tick']) assert.ok(handlers.has(a), `handler ${a} not found`);
  for (const a of ['events', 'reply', 'rename', 'delete', 'terminal', 'stack-pick']) assert.ok(mapped.has(a), `actionOf does not know ${a}`);
  // A field of a request body is not a route action.
  assert.ok(!handlers.has('preview-track'), 'preview-track is goalRequest?.action, not a route action');
});

test('every /api/tasks/:id/<action> handler is mapped by actionOf (authorized by can()) or explicitly exempt', () => {
  const open = [...handlers].filter((a) => !mapped.has(a) && !(a in EXEMPT)).sort();
  assert.deepEqual(open, [], `no authorization runs for ${open.map((a) => `"${a}"`).join(', ')}: add a case to actionOf in server/routes/tasks.ts (the Action it needs, authz.ts) or, if its handler checks the caller itself, an entry with the reason to EXEMPT in this test`);
});

test('an exemption is a real handler that actionOf still does not map', () => {
  for (const a of Object.keys(EXEMPT)) {
    assert.ok(handlers.has(a), `EXEMPT "${a}" has no handler any more: remove it`);
    assert.ok(!mapped.has(a), `EXEMPT "${a}" is mapped by actionOf now: remove it from EXEMPT`);
  }
});
