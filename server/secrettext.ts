// One redaction rule for diagnostics that leave their own module: persisted tool-call arguments and stderr tails.
// Keeps API keys, connector tokens, Dreamshift's own keys and PEM private key blocks out of disk files and task errors.
const SECRET_PATTERNS = /\b(?:sk-ant-[\w-]+|sk-or-[\w-]+|sk-[\w-]{20,}|[sr]k_(?:live|test)_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abceprsd][.-][A-Za-z0-9.-]+|xapp-[A-Za-z0-9.-]+|AIza[0-9A-Za-z_-]{30,}|(?:tdk|tdv|tdwh|tdai)_[A-Za-z0-9_-]{16,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16})|(\bBearer\s+)[\w.~+/=-]{8,}/g;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

export function scrubSecretText(text: string): string {
  return text.replace(PRIVATE_KEY, '[hidden]').replace(SECRET_PATTERNS, (_m, bearer) => (bearer ? `${bearer}[hidden]` : '[hidden]'));
}
