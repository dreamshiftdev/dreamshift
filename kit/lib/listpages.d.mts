/** Whether a list's cursor asks for a later page (a text that is not empty). */
export function isCursor(c: unknown): c is string;
type Page = { result?: unknown; error?: unknown } | null | undefined;
/** All pages of an MCP list as one answer without a cursor; `whole` false: a page failed, do not keep it. */
export function allPages<T extends Page>(method: string, ask: (cursor?: string) => Promise<T>): Promise<{ answer: T; whole: boolean }>;
