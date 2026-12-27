import { read, write } from './newdraft.ts';

/** The New bot form (HireBot.tsx) as the person left it, kept on this device like New task's text (newdraft.ts):
 *  New task and back, Esc or a reload never loses it (#7874). The whole form, not only the text: the text back with
 *  Full autonomy instead of the picked permission would make another Bot than the person set up. */
export type BotDraft = {
  name: string;
  want: string;
  presetId: string;
  face: string;
  faceTouched: boolean;
  level: 0 | 1 | 2 | 3;
  budget?: number;
};

// Not `draft:hire`: dictated text waits there until the form opens (voicetext.ts `draftKey`).
const KEY = 'new-bot-draft';

/** Saves the form. Without a name and a job (or without a draft: the Bot is created) nothing stays. */
export function saveBotDraft(draft?: BotDraft) {
  write(KEY, draft && (draft.name.trim() || draft.want.trim()) ? JSON.stringify(draft) : null);
}

/** The saved form, or null: none, or a damaged one (never half a form). */
export function openBotDraft(): BotDraft | null {
  try {
    const d = JSON.parse(read(KEY) ?? 'null') as BotDraft | null;
    const whole =
      !!d &&
      [d.name, d.want, d.presetId, d.face].every((v) => typeof v === 'string') &&
      typeof d.faceTouched === 'boolean' &&
      [0, 1, 2, 3].includes(d.level) &&
      (d.budget === undefined || typeof d.budget === 'number');
    return whole ? d : null;
  } catch {
    return null;
  }
}
