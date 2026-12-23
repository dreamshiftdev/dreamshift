---
paths:
  - "server/smscode.ts"
  - "server/smsflow.ts"
  - "server/loginfill.ts"
  - "ios/Dreamshift/SMSCodes.swift"
  - "server/smscode.test.ts"
  - "ios/DreamshiftTests/SMSCodeTests.swift"
---

SMS codes (docs/logins.md "SMS codes"): `server/smscode.ts` (requests per task + site, kept in `sms-requests.json` until decided, the code in memory only, 5 min, one fill; a fill that typed nothing hands it back (`returnCode`), never once its task ended, `endTaskSms`), `server/smsflow.ts` (the agent tool `sms_code` in `tools.ts`: https tab, the fill through `loginfill.ts`), approve/deny only on the phone listener (`/api/vault/sms/<id>/…`, `mobile.ts`), `ios/Dreamshift/SMSCodes.swift` (the `KeepSMSCodeIntent` a Shortcuts automation runs on an incoming SMS, the codes kept 10 min in this device's Keychain, the request rows on the Protected page with a one-time-code field and Face ID). The words before a code (English, German, Spanish) are one rule on both phones: change `SMSCode.extract` and `SmsCode` in `android/app/src/main/java/dev/taskdesk/mobile/vault/Sms.kt` together, with the same cases. Tests `server/smscode.test.ts`, `ios/DreamshiftTests/SMSCodeTests.swift`, `android/app/src/test/java/dev/taskdesk/mobile/SmsCodeTest.kt`.

See also (notes that name the same files; read them before you change shared rules): `website-logins`.
