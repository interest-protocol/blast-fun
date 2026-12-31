import type { TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";

/** What the server says of whoever is behind a wallet or a trade: the person, null for nobody, undefined while it has not said, could not, or said it too long ago. */
export type Who = TraderProfile | null | undefined;

/**
 * The one rule for what may be told of them, which every place in the coin's table reads: the row, the trade in full, what
 * a search finds and what the chart gets. `profile` is the name that may stand. `figures`: so may what gives away more than
 * the trade itself, which is what they hold and what they made. That takes a name whose owner shows their portfolio, a
 * wallet the server says is nobody's, or the viewer's own. Anything not known is the address, with nothing else.
 */
export function whoShows(who: Who, own = false): Readonly<{ profile: TraderProfile | null; figures: boolean }> {
  return { profile: who ?? null, figures: own || who === null || who?.sharesPortfolio === true };
}
