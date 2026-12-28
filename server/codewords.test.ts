// The words of a code field in the login and card fill: the `labels` (also run by Android's autofill) and `cardCodes`
// of web/sms.cases.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cases from '../web/sms.cases.json' with { type: 'json' };
import { CARD_CODE_JS } from './cardfill.ts';

test('a field names a sign-in code or the card code by the shared words', () => {
  const { codeLabel, cardCode } = new Function(`${CARD_CODE_JS} return { codeLabel, cardCode };`)() as Record<string, (s: string) => boolean>;
  for (const c of cases.labels) assert.equal(codeLabel(c.text), c.want, c.text);
  for (const c of cases.cardCodes) assert.equal(cardCode(c.text), c.want, c.text);
});
