import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoIn, PRACTICE_BOT_ID } from './demolink.ts';
import { installDemo } from './demomode.ts';
import { setLang } from './i18n.ts';
import { DE } from './i18n/de.ts';
import { ES } from './i18n/es.ts';
import data from './demo.json' with { type: 'json' };

type Named = { id: string; title?: string; text?: string; bot?: { name: string } };

test('the demo follows a language picked in it: the samples change, the person’s own words and the real app’s language stay', async () => {
  const kept = new Map([['taskdesk-lang', 'en']]);
  const real = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  const location = new URL(demoIn('http://localhost/demo.html?app=1#/settings/app', 'de'));
  assert.equal(location.href, 'http://localhost/demo.html?app=1&lang=de#/settings/app');
  Object.assign(globalThis, { window: globalThis, location });
  Object.defineProperty(globalThis, 'localStorage', { value: real, configurable: true });
  const get = async (path: string) => (await (await fetch(path)).json()) as never;
  const task = async (id: string) => (await get('/api/tasks') as Named[]).find((x) => x.id === id);
  const [sample] = data.tasks;
  const [todo] = data.todos;
  const bot = data.tasks.find((x) => x.id === PRACTICE_BOT_ID)!;

  // A reload opens it in the language of its address.
  installDemo(Date.now(), { still: true, lang: location.searchParams.get('lang') });
  assert.equal((await task(sample.id))?.title, DE[sample.title]);

  const mine = (await (await fetch('/api/tasks', { method: 'POST', body: JSON.stringify({ prompt: 'Water the plants' }) })).json()) as Named;
  setLang('es');
  assert.equal((await task(sample.id))?.title, ES[sample.title]);
  assert.equal((await task(bot.id))?.bot?.name, ES[bot.title]);
  assert.equal((await get('/api/todos') as { todos: Named[] }).todos.find((x) => x.id === todo.id)?.text, ES[todo.text]);
  assert.equal((await task(mine.id))?.title, 'Water the plants');
  assert.equal(kept.get('taskdesk-lang'), 'en');
});
