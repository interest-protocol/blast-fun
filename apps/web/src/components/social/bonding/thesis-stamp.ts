import { COIN_THESIS_REFUSAL_COPY, type CoinThesis, type CoinThesisLive, type CoinThesisRefusal, type CoinThesisStamp } from "@blast/core/web/contracts/coin-theses.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { exactAtoms, exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { servedUsd, shortDollars } from "@blast/core/lib/format.ts";
import { marketCapRate } from "@blast/core/modules/social/prices/valuation.ts";
import { compactBalance, holderShare } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { StampFigures, StampLive } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";

const ZERO = BigInt(0);
const BPS = BigInt(10_000);
const DUST = "<0.01%";

/** A share of supply as the holders list reads it; a holding under a basis point reads `<0.01%`. */
const shareOf = (bps: number | null) => (bps === 0 ? DUST : holderShare({ share_bps: bps }));

function stampShare(balance: bigint, supply: string | null): string | null {
  if (supply === null || BigInt(supply) === ZERO) return null;
  return shareOf(Number((balance * BPS) / BigInt(supply)));
}

/** A position as the rows and the box draw it, whatever the API calls its parts. */
export type ThesisPosition =
  | Readonly<{ kind: "held" | "none"; atoms: string; decimals: number; supply: string | null; priceUsd: string | null; asOfMs: number }>
  /** No size is shown: neither "No position" nor a missing price. */
  | Readonly<{ kind: "private" }>;

/**
 * The one reader of the API's stamp. A thesis without one is private; the final stamp contract will say how it marks
 * a private position, and only this function changes for it.
 */
export function positionOf(stamp: CoinThesisStamp | null): ThesisPosition {
  if (stamp === null) return { kind: "private" };
  return {
    kind: stamp.balance_atoms === "0" ? "none" : "held", atoms: stamp.balance_atoms, decimals: stamp.decimals,
    supply: stamp.supply_atoms, priceUsd: stamp.price_usd, asOfMs: stamp.as_of_ms,
  };
}

/** The size the thesis was posted from: share of supply and value, or words when there are neither. */
export function stampFigures(position: ThesisPosition): StampFigures {
  if (position.kind === "private") return { words: "Position private" };
  if (position.kind === "none") return { words: "No position" };
  const balance = BigInt(position.atoms);
  const share = stampShare(balance, position.supply);
  const worth = marketCapRate(position.priceUsd, balance, position.decimals);
  if (share === null && worth === null) return { words: `${stampAmount(position)} held` };
  return { share, value: worth && shortDollars(Number(worth)), muted: share === DUST };
}

/** What a holder has now, in the stamp's own columns. */
export function holderFigures(holder: Pick<HomeHolderPosition, "share_bps" | "value_usd" | "balance">): StampFigures {
  const share = shareOf(holder.share_bps);
  return { share, value: holder.value_usd === null ? null : shortDollars(servedUsd(holder.value_usd, holder.balance)), muted: share === DUST };
}

/** The tokens held when posting, as the holders list reads a balance: `12.4M`. */
export function stampAmount({ atoms, decimals }: Readonly<{ atoms: string; decimals: number }>): string {
  const amount = exactAtoms(atoms, decimals);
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

/** What became of the position since; a thesis posted without one says why its author could post, a private one nothing. */
export function stampLive(position: ThesisPosition, live: CoinThesisLive | null): StampLive | null {
  if (position.kind === "private") return null;
  if (live) return LIVE[live.state]("change_pct" in live ? groupDigits(String(live.change_pct)) : "");
  return position.kind === "none" ? { text: "Traded before" } : null;
}

/** Why the viewer can't post, naming the coin. */
export function refusalCopy(reason: CoinThesisRefusal, symbol: string): string {
  return COIN_THESIS_REFUSAL_COPY[reason].replace("{symbol}", () => `$${symbol}`).replaceAll("'", "’");
}

/**
 * The list with the theses this viewer posted on this visit, until the cached page (10 s) carries them: the
 * newest first, taking their earlier thesis's row and counting it. Each author keeps one row, their newest, as an
 * author who posts between two pages is served on both.
 */
export function withPosted(theses: readonly CoinThesis[], posted: readonly CoinThesis[]): readonly CoinThesis[] {
  return onePerAuthor(mergePosted(theses, posted));
}

function onePerAuthor(theses: readonly CoinThesis[]): readonly CoinThesis[] {
  const seen = new Set<string>();
  return theses.filter(({ author }) => !seen.has(author.callsign) && seen.add(author.callsign));
}

function mergePosted(theses: readonly CoinThesis[], posted: readonly CoinThesis[]): readonly CoinThesis[] {
  const missing = posted.filter((thesis) => !theses.some((row) => row.thesis_id === thesis.thesis_id));
  const newest = missing[0];
  if (!newest) return theses;
  const before = theses.find((row) => row.author.callsign === newest.author.callsign);
  // The page already shows a later thesis of theirs, posted from another tab.
  if (before && before.created_at_ms > newest.created_at_ms) return theses;
  const earlier = missing.length - 1 + (before ? (before.earlier_count ?? 0) + 1 : 0);
  return [{ ...newest, earlier_count: earlier }, ...theses.filter((row) => row !== before)];
}
