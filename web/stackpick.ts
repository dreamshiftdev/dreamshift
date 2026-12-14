// One decision-stack pick request at a time: while any pick is in flight, further
// picks wait. Otherwise a second pick's `finishing` banner hides the first one's
// error, and its next-card math sees cards the first pick already answered (#3097).

/** A pick request is still in flight (Stack.tsx tracks them in a set, by card). */
export const pickInFlight = (sending: ReadonlySet<string>): boolean => sending.size > 0;
