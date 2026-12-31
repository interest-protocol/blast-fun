/**
 * The one rule for a count from the server, such as a day of DEX trades: an answer replaces the one held, whole, unless
 * it is of an earlier point on the chain, by `clockOf` (a checkpoint, or the time counted to). Servers and caches answer
 * out of order, so the last to arrive is not always the newest. No answer replaces nothing, and what stays is the same
 * object, so it keeps the time it carries. The figure then shows that time, or goes once it is too old.
 */
export function newestAnswer<Answer>(held: Answer | null | undefined, next: Answer | null | undefined, clockOf: (answer: Answer) => number): Answer | null {
  if (held == null || next == null) return next ?? held ?? null;
  return clockOf(next) < clockOf(held) ? held : next;
}
