// Latin letters that normalize('NFKD') does not split into a base letter and a mark, so the step that keeps a to z
// would drop them ("Akıncı" → "ak-nc", "Søren" → "s-ren"). Spelled in ASCII before that step, for every name → id or
// slug rule (server/addperson.ts, server/folderpick.ts, slug in lib/util.mjs). Pure, no dependencies.

const SPELL = {
  ı: 'i', // Turkish, Azerbaijani dotless i (İ already splits into I and a dot)
  ø: 'o', Ø: 'O', ǿ: 'o', Ǿ: 'O', // Danish, Norwegian, Faroese (accented forms are their own code points)
  æ: 'ae', Æ: 'AE', ǽ: 'ae', Ǽ: 'AE', ǣ: 'ae', Ǣ: 'AE',
  œ: 'oe', Œ: 'OE',
  ł: 'l', Ł: 'L', // Polish
  đ: 'd', Đ: 'D', // Croatian, Serbian, Bosnian, Vietnamese
  ð: 'd', Ð: 'D', // Icelandic, Faroese
  þ: 'th', Þ: 'TH', // Icelandic
  ß: 'ss', ẞ: 'SS', // German
  ħ: 'h', Ħ: 'H', // Maltese
  ŧ: 't', Ŧ: 'T', // Sami
}
const LETTERS = new RegExp(`[${Object.keys(SPELL).join('')}]`, 'g')

/** The text with those letters spelled in ASCII; every other character as it was. */
export const spellLetters = s => s.replace(LETTERS, c => SPELL[c])
