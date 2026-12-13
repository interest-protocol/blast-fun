import { ago, servedText, shortAddress, shortQty, signPct } from "@blast/core/web/format.ts";
import { shareText } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { exactAtoms, exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

/**
 * One row of the board's Holders tape: who holds it, how much of the supply, what it is worth, what
 * they paid, what they are up, and the thesis they wrote about the coin.
 *
 * Holders leads the tape and is its default tab (Jose, 2026-12-11, from a Fomo coin page): the
 * question "who else is in this, and why" is the one a trader opens a coin to answer, and a tape
 * that opens on anonymous trades answers it last.
 */
export type HolderRow = Readonly<{
  /** The row's key: the account's callsign, or the wallet address. Stable across reads and pages. */
  key: string;
  rank: number;
  name: string;
  /** The full value to copy, where the name on screen is a shortened address; null for an account. */
  address: string | null;
  /** `/@callsign`, or null for a wallet with no account. */
  path: string | null;
  verified: boolean;
  /** The share of supply as a fraction of 1, for the bar; null when the read has no share. */
  shareFraction: number | null;
  share: string | null;
  value: string | null;
  /** What they paid per whole token on average; null when the basis is incomplete, never a guess. */
  averageEntry: string | null;
  profit: Profit | null;
  thesis: Thesis | null;
}>;

export type Profit = Readonly<{ text: string; direction: "up" | "down" | "flat" }>;

/** The holder's latest why about this coin: two clamped lines, its rockets and its age. */
export type Thesis = Readonly<{ text: string; rockets: number | null; age: string | null; entryId: string | null }>;

/**
 * What the holder is up or down on this coin, signed, as a percentage of what they paid.
 *
 * The board reads a percentage in this column, not dollars (`pct(up)`, Coin.dc.html): the row
 * beside it already says what the stake is worth, and one short token is what fits a 78px column
 * on one line, so no row grows a second line when a big win lands and the tape stays level.
 *
 * A loss renders in full and in red. The arcade voice is how we talk, not a reason to hide
 * someone's loss from them (Jose, 2026-12-11), so nothing here softens, abbreviates or drops a
 * negative that it would have shown as a gain.
 */
export function holderProfit(multiple: string | null, pnlUsd: string | null, basisUsd: string | null): Profit | null {
  const change = holderChange(multiple, pnlUsd, basisUsd);
  if (change === null) return null;
  const percent = change * 100;
  // A twentieth of a percent either way is not a direction anyone should read a colour from.
  if (Math.abs(percent) < 0.05) return { text: "0%", direction: "flat" };
  const direction = percent > 0 ? "up" : "down";
  /*
   * `signPct` is how every signed percentage in the app reads, so this column reads like the rest
   * of them. Past 10x it stops being one: "+823,045,110%" is a figure nobody takes in, and it runs
   * out of a 78px column and over the thesis beside it. A win that big reads as the multiple a
   * trader says out loud, compacted the way every other big number here is.
   *
   * Unsigned, because a multiple is a count and not a change: the app writes `4.2x` everywhere
   * else, and `+10x` reads as eleven times to anybody who reads the plus. The direction is still
   * carried -- by the colour and by `direction`, which is what the row is coloured from.
   */
  const text = change + 1 >= 10 ? `${shortQty(change + 1)}\u00d7` : signPct(percent);
  return { text, direction };
}

/**
 * The change on what they paid, as a fraction of it. `pnl_multiple` answers it outright; a read
 * that gives only the two amounts answers it from those, and one that gives neither answers it
 * not at all. Nothing here divides by a basis of zero to make a number.
 */
function holderChange(multiple: string | null, pnlUsd: string | null, basisUsd: string | null): number | null {
  if (multiple !== null) {
    const times = Number(multiple);
    if (Number.isFinite(times) && times >= 0) return times - 1;
  }
  if (pnlUsd === null || basisUsd === null) return null;
  const pnl = Number(pnlUsd);
  const basis = Number(basisUsd);
  if (!Number.isFinite(pnl) || !Number.isFinite(basis) || basis <= 0) return null;
  return pnl / basis;
}

/**
 * The holder's thesis, or null when there is none to show.
 *
 * `why_rockets` and `why_at_ms` are opt-in (`?why=1`) and so arrive as `undefined` for a caller that
 * did not ask, which is a different thing from a holder with no thesis: `undefined` means nobody
 * asked, `null` means asked and there is none. Either way the row shows what it has rather than a
 * zero nobody measured.
 */
export function holderThesis(holder: HomeHolderPosition, nowMs: number): Thesis | null {
  const text = holder.why;
  if (text === null || text === undefined || text.trim() === "") return null;
  const writtenMs = holder.why_at_ms ?? null;
  return {
    text,
    rockets: holder.why_rockets ?? null,
    age: writtenMs === null ? null : ago(writtenMs, nowMs),
    entryId: holder.why_entry_id ?? null,
  };
}

/** The holder's name on screen, and the full address to copy when the name is a shortened one. */
function holderWho(actor: HomeHolderPosition["actor"]) {
  if (actor.type === "account") {
    return {
      key: actor.callsign,
      name: actor.display_name ?? `@${actor.callsign}`,
      address: null,
      path: actor.path,
      verified: actor.verified,
    };
  }
  // `short` is the read's own shortening; `shortAddress` only covers a row that arrives without one.
  return {
    key: actor.address,
    name: actor.short || shortAddress(actor.address),
    address: actor.address,
    path: null,
    verified: false,
  };
}

/**
 * The tape's rows from the holders read, in the read's own order (largest first).
 *
 * `basis_complete` is honoured rather than ignored: an average buy worked out from a partial trade
 * history is a number the page would be stating as fact, and a trader sizes a buy against it.
 */
/**
 * A holder's share, where zero does not mean none.
 *
 * The server floors `share_bps`, so anybody holding less than a hundredth of a percent arrives as
 * `0` -- and they are in the top eight, so they hold something by definition. A dash there says
 * "we do not know", which is the one thing that is not true: we know it is small. The shared
 * `shareText` reads an exact count, where zero really is none, so the two cannot be the same
 * function; this is the floored reading and that is the counted one.
 *
 * Live today, HEAR's top eight run 3516, 167, 131, 2 and 1 basis points. One basis point is one
 * trade from zero, which is why this is written before anybody has seen it.
 */
function holderShare(holder: HomeHolderPosition): string | null {
  if (holder.share_bps === null) return null;
  return holder.share_bps === 0 ? "<0.01%" : shareText(holder.share_bps);
}

/** The coin's supply in circulation, as the page's own headline and chart axis measure it. */
export type TapeSupply = Readonly<{ atoms: bigint; decimals: number }>;

/**
 * What the holder bought in at, as a market cap.
 *
 * The read answers a price per coin, and the board asks for the cap -- which is the right question,
 * because nothing else on this page is a price per coin. The viewer's own line directly above the
 * tape already reads "In at $12K", computed as average cost times the supply in circulation
 * (`holder-line.ts`), and the chart defaults to market cap. A per-coin price in this column cannot
 * be read against either of them, so the page would be stating one quantity two ways.
 *
 * Computed with the same exact-amount arithmetic as `holderLine`, not with floating point: these
 * are token atoms times a decimal price, and `Number` loses cents on both ends of that.
 *
 * Null without a supply, which is honest rather than a fallback: a cap needs one, and a page that
 * does not know the supply does not know the cap. The column drops for everybody in that case, the
 * same as when the basis is unanswered, so no row shows a dash where another shows a figure.
 */
function entryCap(holder: HomeHolderPosition, supply: TapeSupply | null): string | null {
  if (!supply || holder.average_entry_usd === null) return null;
  const price = exactDecimal(holder.average_entry_usd);
  const whole = exactAtoms(supply.atoms, supply.decimals);
  if (!price?.n || !whole?.n) return null;
  const cap = multiplyExact(price, whole);
  return cap === null ? null : readableUsd(exactText(cap));
}

export function holderRows(holders: readonly HomeHolderPosition[], nowMs: number, supply: TapeSupply | null = null): readonly HolderRow[] {
  return holders.map((holder, index) => ({
    ...holderWho(holder.actor),
    rank: index + 1,
    shareFraction: holder.share_bps === null ? null : Math.min(1, holder.share_bps / 10_000),
    share: holderShare(holder),
    value: holder.value_usd === null ? null : servedText(holder.value_usd, holder.balance, readableUsd(holder.value_usd)),
    averageEntry: holder.basis_complete ? entryCap(holder, supply) : null,
    profit: holder.basis_complete ? holderProfit(holder.pnl_multiple, holder.pnl_usd, holder.basis_usd) : null,
    thesis: holderThesis(holder, nowMs),
  }));
}

/**
 * Which of the tape's three answered-or-not columns to draw at all.
 *
 * A dash is the honest mark for a figure one holder is missing while the others have it. It is the
 * wrong mark for a figure the read cannot answer for anybody: eight dashes under a heading called
 * Profit reads as eight flat positions, and a heading over nothing says the page is broken when the
 * page is fine. So a column the whole page cannot answer is not drawn, and the ones that remain
 * take the width back.
 *
 * This is not hypothetical. The deployed backend runs `main`, whose holders read keys the cost
 * basis by the sale (`packages/server/src/modules/social/home/holders.ts:306` on `main`), so a coin
 * that never had a presale — every bonding and every graduated coin — answers `UNKNOWN_BASIS` for
 * every holder. `dev` keys it by the coin instead (`:384`, commit 5c2be5e46) and answers properly.
 * The tape renders four columns against one backend and seven against the other, with no flag to
 * set and nothing to change here when the release lands.
 */
export type TapeColumns = Readonly<{ entry: boolean; profit: boolean; thesis: boolean }>;

/**
 * The set a reader keeps, once the page has answered one.
 *
 * `tapeColumns` asks what this read answers, which changes between reads: the thesis column is
 * drawn when any of the top eight wrote one, so the day the one writer is outbid out of eighth
 * place, three columns leave the table and Value slides 184px at a 1280 window -- 366px in the
 * four-column set the deployed backend answers today. That is a column vanishing under the eyes of
 * someone reading it, which is worse than a column that was never there.
 *
 * So a column may arrive and may not leave: the set only ever widens while the reader is on this
 * coin. The card is keyed by launch, so moving to another coin starts the question again rather
 * than carrying one coin's answer onto the next.
 */
export function settledColumns(settled: TapeColumns, answered: TapeColumns): TapeColumns {
  return {
    entry: settled.entry || answered.entry,
    profit: settled.profit || answered.profit,
    thesis: settled.thesis || answered.thesis,
  };
}

/** Whether two sets name the same columns, so state is only written when the set really widened. */
export function sameColumns(one: TapeColumns, other: TapeColumns): boolean {
  return one.entry === other.entry && one.profit === other.profit && one.thesis === other.thesis;
}

export function tapeColumns(rows: readonly HolderRow[]): TapeColumns {
  /*
   * Each column answers for itself, from the figures the rows actually carry.
   *
   * These two used to stand or fall together, because both were the cost basis answered twice and
   * both were gated on the same `basis_complete`. Bought at now needs a second thing -- the supply,
   * because it is a market cap and not a price per coin -- so they can part: a page with the basis
   * and no supply has a profit for every holder and a cap for none. Coupled, that drew the heading
   * "Bought at" over eight dashes, which is the exact fault this function exists to prevent.
   *
   * Profit is self-contained and so cannot be the one that goes missing; the reverse pairing, a cap
   * with no profit, cannot happen, because both still need the basis before either needs anything
   * else.
   */
  return {
    entry: rows.some((row) => row.averageEntry !== null),
    profit: rows.some((row) => row.profit !== null),
    thesis: rows.some((row) => row.thesis !== null),
  };
}
