// The words that name a sign-in code (web/sms.words.json), for the page functions that look for a code field: the
// website login (loginfill.ts FILL_FN) and the card fill (cardfill.ts CARD_FN, a card code that is no sign-in code).
// The same list and rule as the phones' SMS code and Android's autofill (SmsCode in android vault/Sms.kt, SMSCode in
// ios SMSCodes.swift); the label cases in web/sms.cases.json run here (codewords.test.ts) and on Android.
import words from '../web/sms.words.json' with { type: 'json' };

/** A list of the word file as one pattern: whole words, `*` any letters, a space up to three other characters. */
const pattern = (list: string[]) =>
  `(?<!\\p{L})(?:${list.map((e) => [...e].map((c) => (c === '*' ? '\\p{L}*' : c === ' ' ? '[^\\p{L}\\p{N}]{0,3}' : c)).join('')).join('|')})(?!\\p{L})`;
const re = (list: string[]) => `new RegExp(${JSON.stringify(pattern(list))}, 'iu')`;

/** Statements for a page function (it runs in the page, without imports). `codeLabel(text)`: a field's words name a
 *  sign-in code (a code word and no veto word), read like the phones read them: every space or line break as one
 *  space, trimmed, a word break inside glued words ("otpCode", "OTPInput"). `codeChannel(text)`: they name how a
 *  sign-in code comes (SMS, e-mail). */
export const CODE_LABEL_JS = `const codeWordRe = ${re(words.code)}, codeVetoRe = ${re(words.veto)}, codeChannelRe = ${re(words.channel)};
  const codeRead = (s) => String(s || '').replace(/[\\t\\n\\v\\f\\r\\x85\\p{Z}]+/gu, ' ').trim()
    .replace(/(\\p{Lu})(\\p{Lu}\\p{Ll}{2})/gu, '$1 $2').replace(/(\\p{Ll})(\\p{Lu})/gu, '$1 $2');
  const codeLabel = (s) => { const t = codeRead(s); return codeWordRe.test(t) && !codeVetoRe.test(t); };
  const codeChannel = (s) => codeChannelRe.test(codeRead(s));`;
