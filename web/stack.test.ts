// The decision stack's shared rules: every case of stack.cases.json (the phone apps run the same file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from './stack.ts';
import type { ChatEvent, StackData } from './api.ts';

type Case = {
  name: string;
  fn: string;
  stack?: StackData;
  skipped?: string[];
  at?: string | null;
  from?: string | null;
  card?: string;
  events?: ChatEvent[];
  pending?: Record<string, S.PendingPick>;
  inFlight?: string[];
  option?: number;
  actor?: string | null;
  now?: number;
  filter?: S.StackFilter;
  want: unknown;
};
const file = JSON.parse(fs.readFileSync(new URL('./stack.cases.json', import.meta.url), 'utf8')) as { stack: StackData; cases: Case[] };

for (const c of file.cases) {
  test(c.name, () => {
    const s = c.stack ?? file.stack;
    const card = (id: string) => s.cards.find((x) => x.id === id)!;
    const got = (() => {
      switch (c.fn) {
        case 'queueOf':
          return S.queueOf(s, c.skipped);
        case 'currentOf':
          return S.currentOf(s, c.skipped, c.at)?.id ?? null;
        case 'nextAfter':
          return S.nextAfter(s, c.skipped ?? [], c.from ?? null);
        case 'nextAfterPending': {
          const eff: StackData = { ...s, cards: S.applyPendingPicks(s.cards, c.pending ?? {}) };
          return S.nextAfter(eff, c.skipped ?? [], c.from ?? null);
        }
        case 'decisionPhase':
          return S.decisionPhase(card(c.card!), new Set(c.inFlight ?? []));
        case 'resolvePickConflict':
          return S.resolvePickConflict(card(c.card!), c.option ?? 0, c.actor ?? null);
        case 'previousOf':
          return S.previousOf(s, c.from ?? null);
        case 'waitsFor':
          return S.waitsFor(s, card(c.card!));
        case 'countsOf':
          return S.countsOf(s);
        case 'positionOf':
          return S.positionOf(s, c.card!);
        case 'stackLine':
          return S.stackLine(s);
        case 'askingCard':
          return S.askingCard(card(c.card!));
        case 'undoKind':
          return S.undoKind(card(c.card!));
        case 'openStackOf':
          return S.openStackOf(c.events!)?.id ?? null;
        case 'monitorStackOf':
          return S.monitorStackOf(c.events!)?.id ?? null;
        case 'graceInfo': {
          const dueAt = S.graceDueAt(s.cards);
          return { count: S.unsentCards(s.cards).length, dueAt: dueAt ?? 0, sec: S.graceCountdownSec(dueAt, c.now ?? 0) };
        }
        case 'filterStackCards':
          return S.filterStackCards(s.cards, c.filter ?? 'all').map((x) => x.id);
        case 'filterCountsOf':
          return S.filterCountsOf(s.cards);
        default:
          throw new Error(`unknown fn ${c.fn}`);
      }
    })();
    assert.deepEqual(got, c.want);
  });
}

test('a failed pick restores the instructions, checklist and error only on its own open card', () => {
  const a = { id: 'a', rev: 1, state: 'open' } as const;
  const b = { ...a, id: 'b' };
  const drafts = new Map([['a', { note: 'Only update docs', skip: [1], rev: 1, error: 'Offline' }]]);
  const empty = { comment: '', leftOut: [], error: null };
  assert.deepEqual(S.pickDraftFor(b, drafts), empty);
  assert.deepEqual(S.pickDraftFor(a, drafts), { comment: 'Only update docs', leftOut: [1], error: 'Offline' });
  assert.deepEqual(S.pickDraftFor({ ...a, rev: 2 }, drafts), { comment: 'Only update docs', leftOut: [], error: 'Offline' });
  assert.deepEqual(S.pickDraftFor({ ...a, state: 'decided' }, drafts), empty);
  assert.deepEqual(S.pickDraftFor(null, drafts), empty);
});
