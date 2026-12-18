import { COIN_THESIS_POSITION_PRIVATE_COPY, COIN_THESIS_REFUSAL_COPY, type CoinThesesPage, type CoinThesis, type CoinThesisLive, type CoinThesisRefusal, type CoinThesisStamp } from "@blast/core/web/contracts/coin-theses.ts";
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
  | Readonly<{ kind: "held" | "none"; traded: boolean; atoms: string; decimals: number; supply: string | null; priceUsd: string | null; asOfMs: number }>
  /** No size is shown: neither "No position" nor a missing price. */
  | Readonly<{ kind: "private" }>;

/** The one reader of the API's stamp. */
export function positionOf(stamp: CoinThesisStamp): ThesisPosition {
  if (stamp.position === "private") return { kind: "private" };
  return {
    kind: stamp.balance_atoms === "0" ? "none" : "held", traded: stamp.eligibility === "traded", atoms: stamp.balance_atoms, decimals: stamp.decimals,
    supply: stamp.supply_atoms, priceUsd: stamp.price_usd, asOfMs: stamp.as_of_ms,
  };
}

/** The size the thesis was posted from: share of supply and value, or words when there are neither. */
export function stampFigures(position: ThesisPosition): StampFigures {
  if (position.kind === "private") return { words: COIN_THESIS_POSITION_PRIVATE_COPY };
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

/** What became of the position since; one posted by a past trader says so, a private one nothing. */
export function stampLive(position: ThesisPosition, live: CoinThesisLive | null): StampLive | null {
  if (position.kind === "private") return null;
  if (live) return LIVE[live.state]("change_pct" in live ? groupDigits(String(live.change_pct)) : "");
  return position.kind === "none" && position.traded ? { text: "Traded before" } : null;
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

/** The viewer's posts no page has reached. A page with the post, or a later one of theirs, has: its stamp is the current one. */
export function unserved(posted: readonly CoinThesis[], theses: readonly CoinThesis[]): readonly CoinThesis[] {
  return posted.filter((thesis) => !theses.some((row) => row.author.callsign === thesis.author.callsign && row.created_at_ms >= thesis.created_at_ms));
}

/** `theses` with the ones a newer read answered as private made so, or the same array when there are none. */
export function withPrivate(theses: readonly CoinThesis[], newer: readonly CoinThesis[]): readonly CoinThesis[] {
  const hidden = new Map(newer.filter(({ stamp }) => stamp.position === "private").map((thesis) => [thesis.thesis_id, thesis.stamp]));
  if (!theses.some(({ thesis_id: id, stamp }) => stamp.position === "shared" && hidden.has(id))) return theses;
  return theses.map((thesis) => ({ ...thesis, ...(hidden.has(thesis.thesis_id) && { stamp: hidden.get(thesis.thesis_id)!, live: null }) }));
}

/** The same for a cached read's pages. */
export function pagesWithPrivate(pages: readonly CoinThesesPage[], newer: readonly CoinThesis[]): readonly CoinThesesPage[] {
  const next = pages.map((page) => ({ page, theses: withPrivate(page.theses, newer) }));
  return next.some(({ page, theses }) => theses !== page.theses) ? next.map(({ page, theses }) => ({ ...page, theses: [...theses] })) : pages;
}

function mergePosted(theses: readonly CoinThesis[], posted: readonly CoinThesis[]): readonly CoinThesis[] {
  const missing = unserved(posted, theses);
  const newest = missing[0];
  if (!newest) return theses;
  const before = theses.find((row) => row.author.callsign === newest.author.callsign);
  const earlier = missing.length - 1 + (before ? (before.earlier_count ?? 0) + 1 : 0);
  return [{ ...newest, earlier_count: earlier }, ...theses.filter((row) => row !== before)];
}
