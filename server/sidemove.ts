// Moving a chat: under another chat as a side chat, and a side chat back to a normal chat (`POST /api/tasks/<id>/side-of`
// {main}). The person asks any of their chats for it, its agent does it (the tool `move_side_chat`). It changes only where
// the chat shows (`Task.sideOf`): the session, the history, the model and the folder stay, and an agent at work goes on.
// Tests: server/sidemove.test.ts.
import { activity, byOf, refOf } from './activity.ts';
import type { Ctx } from './ctx.ts';
import { madeSideChatNote, movedNote, normalChatNote, sideChatAddedNote, sideChatLeftNote } from './prompts.ts';
import { getSettings, saveSettings } from './settings.ts';
import { getTask, listTasks, updateTask, type Task } from './store.ts';

/** Why a chat cannot move; the agent tells the person. */
export const MOVE_WHY = {
  archived: 'Bring the chat back from Archive first.',
  special: 'Only a normal chat can be or have a side chat (not an incognito chat or a chat of the Inbox or WhatsApp).',
  bot: 'A Bot stays a chat of its own. It can have side chats.',
  scheduled: 'A scheduled chat stays a chat of its own, so you find it in Scheduled.',
  moving: 'This chat is moving to someone else.',
  owner: 'Both chats must belong to the same person.',
  itself: 'A chat cannot be its own side chat.',
} as const;

const special = (t: Task) => !!t.channel || !!t.incognito;

/** Why `t` cannot go under `main`; null: it can. */
function problem(t: Task, main: Task): string | null {
  if (special(t) || special(main)) return MOVE_WHY.special;
  if (t.bot) return MOVE_WHY.bot;
  if (t.workflow?.jobs.length) return MOVE_WHY.scheduled;
  if (t.status === 'archived' || main.status === 'archived') return MOVE_WHY.archived;
  if (t.ownerOffer?.taken || main.ownerOffer?.taken) return MOVE_WHY.moving;
  if (t.id === main.id) return MOVE_WHY.itself;
  if ((t.owner ?? null) !== (main.owner ?? null)) return MOVE_WHY.owner;
  return null;
}

/** What an agent hears about a move, with its next turn. Only the newest counts: one about the same chat that it has not
 *  read yet is replaced. */
function note(id: string, moved: Task, text: string) {
  const t = getTask(id);
  if (!t) return;
  const start = movedNote(moved.id);
  updateTask(id, { notes: [...(t.notes ?? []).filter((n) => !n.startsWith(start)), `${start} ${text}]`] });
}

/** A normal chat shows in the project its main chat is in, unless it has one of its own. A failed save only leaves it
 *  outside: the move itself stands. */
function joinProject(t: Task, main: Task) {
  const person = t.owner ?? null;
  const { sidebar } = getSettings(person);
  const project = sidebar.taskProjects[main.id];
  if (!project || sidebar.taskProjects[t.id]) return;
  try {
    saveSettings({ sidebar: { ...sidebar, taskProjects: { ...sidebar.taskProjects, [t.id]: project } } }, person);
  } catch (e) {
    console.error('[side-of] could not save the project:', e instanceof Error ? e.message : e);
  }
}

/**
 * Moves `task` under `to` (a side chat there stands for its main chat), or makes it a normal chat (`to` null). Its own
 * side chats come along (`along`: how many), so there is always one level.
 */
export function moveSide(ctx: Ctx, task: Task, to: Task | null): { main: string | null; already?: true; along?: number } | { error: string } {
  const from = (task.sideOf && getTask(task.sideOf)) || null;
  const main = to && ((to.sideOf && getTask(to.sideOf)) || to);
  if ((main?.id ?? null) === (from?.id ?? null)) return { main: main?.id ?? null, already: true };
  const why = main && problem(task, main);
  if (why) return { error: why };

  const own = main ? listTasks().filter((t) => t.sideOf === task.id) : [];
  for (const s of own) {
    updateTask(s.id, { sideOf: main!.id });
    note(s.id, s, madeSideChatNote(main!, s));
  }
  if (!main) joinProject(task, from!);
  updateTask(task.id, { sideOf: main?.id ?? null });

  if (from) {
    note(from.id, task, sideChatLeftNote(task));
    activity(from.id, 'split', main ? 'Side chat moved away' : 'Side chat made a normal chat', { ref: refOf(task.id), by: byOf(ctx, from.id) });
  }
  if (main) {
    note(main.id, task, sideChatAddedNote(task));
    activity(main.id, 'split', 'Side chat added', { ref: refOf(task.id), by: byOf(ctx, main.id) });
  }
  note(task.id, task, main ? madeSideChatNote(main, task) : normalChatNote(from!));
  const by = byOf(ctx, task.id);
  // Another chat's agent is the link of the row, so the row then does not name the main chat ("… of <the agent's chat>").
  if (main) activity(task.id, 'split', by.foreign ? 'Made a side chat' : 'Made a side chat of', { ref: refOf(main.id), by });
  else activity(task.id, 'split', 'Made a normal chat', { by });
  return { main: main?.id ?? null, ...(own.length ? { along: own.length } : {}) };
}
