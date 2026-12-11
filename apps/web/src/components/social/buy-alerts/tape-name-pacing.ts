/**
 * How often, and how fast, the tape asks who a wallet is.
 *
 * Its own module because `TapeNames.tsx` exports a component, and a module that exports a component
 * exports nothing else (`react-doctor/only-export-components`); these are also what the host's tests
 * measure, and a pure module is cheaper to measure than a mounted host.
 */

/** The followed people are read once and stay fresh this long; a follow or unfollow here reads them again. */
export const FOLLOWING_WALLETS_STALE_MS = 10 * 60_000;
/**
 * The pace of the name reads.
 *
 * A fill nothing can already name is read as soon as it is on screen, after a short wait plus a spread
 * of up to `LOOKUP_SPREAD_MS`. The wait lets the fills of one moment queue together; the spread is
 * because every tab watching the same board gets the same fill at the same instant, and ten thousand
 * tabs asking in the same 50 ms would be a stampede however cacheable the URL is. One read at a time,
 * `LOOKUP_GAP_MS` between them.
 *
 * **Each read is one fill, not one wallet.** The URL is the fill's own cursor, so it is identical in
 * every tab and the answer is shared for 10 s at the edge and coalesced per cursor at the origin: one
 * read serves every tab that saw that fill. But a second fill by the same trader is its own ask, even
 * seconds later -- an answer belongs to the fill that asked for it and settles no other, which is what
 * stops one fill's answer being pinned to a different trade. So size a tab's cost as **one read per
 * fill it shows by someone it cannot already name**, not one per distinct wallet: a trader filling
 * repeatedly costs a read each time. The one thing that costs nothing is a trader the viewer follows,
 * whose name the followed-wallets read already carries.
 *
 * A read that fails waits `FAIL_HOLD_MS`, doubled per failure up to `FAIL_HOLD_CAP_MS` and spread, so
 * a sick endpoint is asked less and less rather than every turn. A refusal is not retried at all.
 */
export const LOOKUP_WAIT_MS = 300;
export const LOOKUP_SPREAD_MS = 1_500;
export const LOOKUP_GAP_MS = 250;
export const LOOKUP_TIMEOUT_MS = 15_000;
export const FAIL_HOLD_MS = 2_000;
export const FAIL_HOLD_CAP_MS = 60_000;
/** A turn that picks up whatever a hold, a hidden tab or a lost notification left behind. */
export const LOOKUP_SWEEP_MS = 30_000;
/**
 * How often names past their window are taken off the tape. It costs nothing — no read, no request —
 * and it has to be its own clock: the tape goes quiet, the phone keeps the last trade on screen, and
 * no fill then arrives to notice that a name has lapsed. Worst case a name is this much older than
 * `ANSWER_TTL_MS` when it goes.
 */
export const EXPIRE_EVERY_MS = 10_000;

/**
 * How long to wait before the next read: the gap between two good ones, or a hold that doubles with
 * each failure in a row up to its cap. Every wait but the gap carries a spread of up to
 * `LOOKUP_SPREAD_MS`, because ten thousand tabs see the same fill in the same instant and a fixed
 * wait would send them all at once.
 */
export function nameReadWait(failures: number, spread: number = Math.random()): number {
  if (failures === 0) return LOOKUP_GAP_MS;
  return Math.min(FAIL_HOLD_MS * 2 ** (failures - 1), FAIL_HOLD_CAP_MS) + spread * LOOKUP_SPREAD_MS;
}
