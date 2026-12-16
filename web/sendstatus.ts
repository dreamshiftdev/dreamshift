import { t } from "./i18n.ts";

type Failure = { error?: string; unsure?: boolean; network?: boolean; message?: string };

// Older failed drafts carry the service's uncertainty in their error text only.
const uncertain = (f: Failure) => f.unsure || f.network || /^Not sure it went out/.test(f.error ?? f.message ?? "");

export const failureLabel = (f: Failure) => uncertain(f) ? t("Delivery unconfirmed") : t("Not sent");

export function failureText(f: Failure): string {
  const error = f.error ?? f.message ?? "";
  if (!uncertain(f)) return t("Not sent: {error}", { error });
  return t("Delivery unconfirmed. Check the conversation before sending again.");
}
