// Text direction of a message's blocks (md.tsx): a block reads in the direction of its first letter, so Arabic,
// Hebrew, Persian and Urdu text starts on the right, with its full stop or colon on its own side.

/** The right-to-left scripts Dreamshift sees: Arabic (Persian and Urdu too), Hebrew, Syriac, Thaana, N'Ko, Adlam. */
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;
const LETTER = /\p{L}/u;

/** `rtl` or `ltr` from the first letter of `text`, as the browser's `dir="auto"` does; null when it has no letter at
 *  all (digits, punctuation), so the block keeps the direction around it. */
export function dirOf(text: string): 'rtl' | 'ltr' | null {
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    return RTL.test(ch) ? 'rtl' : 'ltr';
  }
  return null;
}
