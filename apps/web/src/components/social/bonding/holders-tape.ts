import { ago, shortAddress, shortQty, signPct } from "@blast/core/web/format.ts";
import { shareText } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";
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
  avatarUrl: string | null;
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
   */
  const text = change + 1 >= 10 ? `+${shortQty(change + 1)}\u00d7` : signPct(percent);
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
      avatarUrl: actor.avatar_url,
      path: actor.path,
      verified: actor.verified,
    };
  }
  // `short` is the read's own shortening; `shortAddress` only covers a row that arrives without one.
  return {
    key: actor.address,
    name: actor.short || shortAddress(actor.address),
    address: actor.address,
    avatarUrl: null,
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
export function holderRows(holders: readonly HomeHolderPosition[], nowMs: number): readonly HolderRow[] {
  return holders.map((holder, index) => ({
    ...holderWho(holder.actor),
    rank: index + 1,
    shareFraction: holder.share_bps === null ? null : Math.min(1, holder.share_bps / 10_000),
    share: shareText(holder.share_bps),
    value: holder.value_usd === null ? null : readableUsd(holder.value_usd),
    averageEntry: holder.basis_complete && holder.average_entry_usd !== null ? readableUsdPrice(holder.average_entry_usd) : null,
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

export function tapeColumns(rows: readonly HolderRow[]): TapeColumns {
  // Average buy and Profit stand or fall together: both are the cost basis answered two ways, both
  // are gated on the same `basis_complete`, and a page that knows what a holder paid but not where
  // they are now is a worse page than one dash in a column that is otherwise answered.
  const basis = rows.some((row) => row.averageEntry !== null || row.profit !== null);
  return { entry: basis, profit: basis, thesis: rows.some((row) => row.thesis !== null) };
}
