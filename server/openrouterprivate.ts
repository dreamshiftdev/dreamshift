// OpenRouter's privacy rule for Dreamshift's own requests, in one place (a leaf module: the usage log, the agent loop
// and the tests import it without the provider table).
/** What every request of Dreamshift's own to OpenRouter carries: only providers that neither store nor train on the
 *  data (OpenRouter's default is "allow": https://openrouter.ai/docs/guides/routing/provider-selection). The agent loop
 *  (loopTarget in runner.ts) and the chat classifier (usagelog.ts) send it; a new caller takes it from here. */
export const OPENROUTER_PRIVATE = Object.freeze({ provider: Object.freeze({ data_collection: 'deny' as const }) });

/** OpenRouter's 404 when that rule leaves no provider of the model ("No endpoints found matching your data policy"). */
const NO_PRIVATE_ENDPOINT = /no endpoints found matching your data policy/i;

/** The person's words for that 404, or null for any other answer: the model has no provider that keeps the data
 *  private, so the chat needs another model. The person's choice, not a fault of Dreamshift (no bug report). */
export function noPrivateEndpoint(status: number, body: string): string | null {
  return status === 404 && NO_PRIVATE_ENDPOINT.test(body)
    ? 'No provider of this model on OpenRouter keeps your data private, so Dreamshift does not send it there. Pick another model: ⌘⇧M (⌘K → Model…).'
    : null;
}
