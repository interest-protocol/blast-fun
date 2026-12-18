import { COIN_THESIS_REFUSAL_COPY, type CoinThesis, type CoinThesisLive, type CoinThesisRefusal, type CoinThesisStamp } from "@blast/core/web/contracts/coin-theses.ts";
import { exactAtoms, exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { shortDollars } from "@blast/core/lib/format.ts";
import { marketCapRate } from "@blast/core/modules/social/prices/valuation.ts";
import { compactBalance, holderShare } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { StampFigures, StampLive } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";

const ZERO = BigInt(0);
const BPS = BigInt(10_000);
const DUST = "<0.01%";

/** The share of supply from exact basis points, as the holders list reads it; a holding under one reads `<0.01%`. */
function stampShare(balance: bigint, supply: string | null): string | null {
  if (supply === null || BigInt(supply) === ZERO) return null;
  const bps = Number((balance * BPS) / BigInt(supply));
  return bps === 0 ? DUST : holderShare({ share_bps: bps });
}

/** The size the thesis was posted from: share of supply and value, or words when there are neither. */
export function stampFigures(stamp: CoinThesisStamp): StampFigures {
  const balance = BigInt(stamp.balance_atoms);
  if (balance === ZERO) return { words: "No position" };
  const share = stampShare(balance, stamp.supply_atoms);
  const worth = marketCapRate(stamp.price_usd, balance, stamp.decimals);
  if (share === null && worth === null) return { words: `${stampAmount(stamp)} held` };
  return { share, value: worth && shortDollars(Number(worth)), muted: share === DUST };
}

/** The tokens held when posting, as the holders list reads a balance: `12.4M`. */
export function stampAmount(stamp: Pick<CoinThesisStamp, "balance_atoms" | "decimals">): string {
  const amount = exactAtoms(stamp.balance_atoms, stamp.decimals);
  return amount ? compactBalance(exactText(amount)) : "0";
}

const LIVE: Readonly<Record<CoinThesisLive["state"], (pct: string) => StampLive>> = {
  still_holds: () => ({ text: "Still holds", tone: "up" }),
  added: (pct) => ({ text: `Added ${pct}% since`, tone: "up" }),
  back_in: () => ({ text: "Back in", tone: "up" }),
  sold: (pct) => ({ text: `Sold ${pct}% since`, tone: "down" }),
  exited: () => ({ text: "Exited", tone: "down" }),
  wallets_changed: () => ({ text: "Wallets changed" }),
};

/** What became of the position since; a thesis posted without one says why its author could post. */
export function stampLive({ stamp, live }: Pick<CoinThesis, "stamp" | "live">): StampLive | null {
  if (live) return LIVE[live.state]("change_pct" in live ? groupDigits(String(live.change_pct)) : "");
  return stamp.balance_atoms === "0" ? { text: "Traded before" } : null;
}

/** Why the viewer can't post, naming the coin. */
export function refusalCopy(reason: CoinThesisRefusal, symbol: string): string {
  return COIN_THESIS_REFUSAL_COPY[reason].replace("{symbol}", () => `$${symbol}`).replaceAll("'", "’");
}

/**
 * The list with the theses this viewer posted on this visit, until the cached page (10 s) carries them: the
 * newest first, taking their earlier thesis's row and counting it.
 */
export function withPosted(theses: readonly CoinThesis[], posted: readonly CoinThesis[]): readonly CoinThesis[] {
  const missing = posted.filter((thesis) => !theses.some((row) => row.thesis_id === thesis.thesis_id));
  const newest = missing[0];
  if (!newest) return theses;
  const before = theses.find((row) => row.author.callsign === newest.author.callsign);
  // The page already shows a later thesis of theirs, posted from another tab.
  if (before && before.created_at_ms > newest.created_at_ms) return theses;
  const earlier = missing.length - 1 + (before ? (before.earlier_count ?? 0) + 1 : 0);
  return [{ ...newest, earlier_count: earlier }, ...theses.filter((row) => row !== before)];
}
