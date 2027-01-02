// A new chat on an Automatic folder, seen by an open window: "Dreamshift is choosing the folder…" goes once the choice is
// made, as it does in a chat loaded later (shared/items/hiddenrows.ts). Runs the real service (testservice.ts) and puts
// its live messages into the chat the way the web does (web/eventstore.ts withLiveEvent).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { removeServiceDirs, startService } from './testservice.ts';
import { until } from './testuntil.ts';
import { withLiveEvent } from '../web/eventstore.ts';

type Ev = Parameters<typeof withLiveEvent>[1];
type Live = { type?: string; taskId?: string; event?: Ev; patch?: boolean };
const lines = (list: Ev[]) => list.filter((e) => e.kind === 'status').map((e) => (e as { text: string }).text);

after(removeServiceDirs);

test('an open window drops the "is choosing the folder…" row when the folder is chosen', async () => {
  // No engine answers, so the choice falls back to the default folder at once.
  const svc = await startService('choice', false, { TASKDESK_CLAUDE: '/usr/bin/false' });
  const base = `127.0.0.1:${svc.port}`;
  const live: Live[] = [];
  const ws = new WebSocket(`ws://${base}/ws`, { headers: { origin: `http://${base}` } });
  try {
    ws.on('message', (d) => live.push(JSON.parse(String(d)) as Live));
    await new Promise<void>((resolve, reject) => ws.once('open', resolve).once('error', reject));
    const headers = { 'x-taskdesk': '1', 'content-type': 'application/json' };
    const made = (await (await fetch(`http://${base}/api/tasks`, { method: 'POST', headers, body: JSON.stringify({ prompt: 'Say hello', cwd: 'auto' }) })).json()) as { id: string };
    const shown = () => live.reduce<Ev[]>((list, m) => (m.type === 'event' && m.taskId === made.id && m.event ? withLiveEvent(list, m.event, m.patch) : list), []);
    const chosen = (l: string) => /^Dreamshift (chose|made)/.test(l);
    await until('the folder is chosen', () => live.some((m) => m.taskId === made.id && m.event?.kind === 'status' && chosen(m.event.text)), 20_000, { detail: () => svc.log() });
    assert.ok(live.some((m) => m.event?.kind === 'status' && /is choosing the folder/.test(m.event.text)), 'the row showed while it chose');
    await until('the row is gone', () => !lines(shown()).some((l) => /is choosing/.test(l)), 3000, { detail: () => lines(shown()).join(' | ') });
    assert.ok(lines(shown()).some(chosen), 'the outcome shows');
  } finally {
    ws.close();
    await svc.stop();
  }
});
