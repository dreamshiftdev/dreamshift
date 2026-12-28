---
paths:
  - "server/smscode.ts"
  - "server/smsflow.ts"
  - "server/loginfill.ts"
  - "ios/Dreamshift/SMSCodes.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/vault/Sms.kt"
  - "web/sms.cases.json"
  - "web/sms.words.json"
  - "server/codewords.ts"
  - "server/cardfill.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/autofill/Fields.kt"
  - "server/smscode.test.ts"
  - "ios/DreamshiftTests/SMSCodeTests.swift"
---

SMS codes (docs/logins.md "SMS codes"): `server/smscode.ts` (requests per task + site, kept in `sms-requests.json` until decided, the code in memory only, 5 min, one fill; a fill that typed nothing hands it back (`returnCode`), never once its task ended, `endTaskSms`), `server/smsflow.ts` (the agent tool `sms_code` in `tools.ts`: https tab, the fill through `loginfill.ts`), approve/deny only on the phone listener (`/api/vault/sms/<id>/…`, `mobile.ts`), `ios/Dreamshift/SMSCodes.swift` (the `KeepSMSCodeIntent` a Shortcuts automation runs on an incoming SMS, the codes kept 10 min in this device's Keychain, the request rows on the Protected page with a one-time-code field and Face ID). The code inside a message: one rule on both phones (`SMSCode` in SMSCodes.swift, `SmsCode` in Android's `vault/Sms.kt`): each code word takes the number nearest to it (after on a tie), amounts, dates, phone groups and masked card ends never count. The words that name a sign-in code, the codes that are none (`veto`: promo, captcha, postal), the ways a code comes (`channel`) and the currency codes are data in one file, `web/sms.words.json`, an iOS bundle resource (`ios/project.yml`) and an Android asset (`demoAssets` in `android/app/build.gradle.kts`); no such word in Swift, Kotlin or the server's source. Every place that looks for a code by its words reads that file: both phones' SMS rule, Android's autofill (`SmsCode.names`/`vetoed` in `autofill/Fields.kt`) and the server's page functions (`CODE_LABEL_JS` in `server/codewords.ts` for `loginfill.ts`, `CARD_CODE_JS` in `cardfill.ts` so a sign-in code is never the card's code). Words that are too wide for a field (the bare word code, PIN) are `smsCode`, read only in an SMS. A new word goes into the file, a new case into `web/sms.cases.json` (`cases`: both phones' tests; `labels`: `server/codewords.test.ts` and Android; `cardCodes`: `server/codewords.test.ts`), never into one app's test. Both phones read the text alike (digits of any script as 0–9, spaces and line breaks as one space, so a French space before a colon counts, glued words split) and no Android regex uses `(?U)`. Tests `server/smscode.test.ts`, `server/codewords.test.ts`, `ios/DreamshiftTests/SMSCodeTests.swift`, Android `SmsCodeTest`.

See also (notes that name the same files; read them before you change shared rules): `website-logins`.
