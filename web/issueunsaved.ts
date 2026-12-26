/** What is typed in a to-do's Title and Notes but not saved yet: both save only when the field loses focus.
 *  An empty title is no change (the old one stays). null when there is nothing to save. */
export function unsavedText(saved: { text: string; notes?: string }, title: string, notes: string): { title?: string; notes?: string } | null {
  const fields: { title?: string; notes?: string } = {};
  const t = title.trim();
  if (t && t !== saved.text) fields.title = t;
  if (notes !== (saved.notes ?? "")) fields.notes = notes;
  return Object.keys(fields).length ? fields : null;
}
