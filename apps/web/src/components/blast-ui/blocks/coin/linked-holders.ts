import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { CoinLinks, HolderCluster } from "@blast/core/modules/launchpad-contract/links.ts";
import { countWords } from "@blast/core/web/format.ts";

/**
 * The verdict on a coin's possibly linked holders, in words and bands. The largest group's share
 * leads: one owner holding 18% is the risk, not three unrelated groups summed.
 */

/** Bands on the largest group's share of supply, in basis points: clean under 5%, watch under 15%, risky at or above. */
export const LINKED_BANDS = [500n, 1_500n] as const;
export type LinkedState = "ok" | "watch" | "risk";

/** The links read as a screen hands it to the blocks: the answer, or where it stands. */
export type LinksRead = Readonly<{
  links: CoinLinks | null; updatedAt: number | null; pending: boolean; failed: boolean; retry: () => void;
  /** SuiNS names of the linked wallets and the dev the screen resolved (on-chain only), by address. */
  names?: ReadonlyMap<string, string>;
  /** The coin's creator, tagged DEV on the map; null when unknown. */
  dev?: string | null;
}>;

export type LinkedUnits = Readonly<{ symbol: string; decimals: number | null }>;

/** The group holding the most, or null with none. */
export function largestCluster(links: CoinLinks): HolderCluster | null {
  return links.clusters.reduce<HolderCluster | null>((top, cluster) => (top === null || cluster.balance > top.balance ? cluster : top), null);
}

export function linkedState(links: CoinLinks): LinkedState {
  const share = largestCluster(links)?.shareBps ?? 0n;
  return share < LINKED_BANDS[0] ? "ok" : share < LINKED_BANDS[1] ? "watch" : "risk";
}

/**
 * The Checks row's band, or why it has none: the panel's verdict waits while the read is in flight
 * ("loading"). Before the row has come into view there is no read and no band; the verdict sits in
 * the same card, so by the time anyone sees it the read has started.
 */
export function linkedCheckState(read: LinksRead): LinkedState | "loading" | "failed" | undefined {
  if (read.links) return linkedState(read.links);
  if (read.failed) return "failed";
  return read.pending ? "loading" : undefined;
}

/** The Checks figure: the largest group's share, or "None found" among the mapped holders. */
export function linkedFigure(links: CoinLinks): string {
  const top = largestCluster(links);
  return top ? bpsPercent(top.shareBps) : "None found";
}

/** Under the figure: what it is ("largest of 3 groups"), or the coverage when there is none. */
export function linkedDetail(links: CoinLinks): string {
  if (links.clusters.length === 0) return `top ${links.holders.length} holders`;
  return links.clusters.length === 1 ? "1 possible owner" : `largest of ${countWords(links.clusters.length, "group", "groups")}`;
}

/** The whole verdict in words, for names and the map's label. */
export function linkedHeadline(links: CoinLinks): string {
  const top = largestCluster(links);
  if (!top) return `No links found among the top ${links.holders.length} holders`;
  const all = links.clusters.length > 1 ? `; ${links.clusters.length} groups hold ${bpsPercent(links.linkedShareBps)} in all` : "";
  return `Possibly one owner holds ${bpsPercent(top.shareBps)} of supply${all}`;
}

/** The top holders in no group, and what they hold together: "64 top holders not linked hold 47.3%". */
export function unlinkedLine(links: CoinLinks): string | null {
  const loose = links.holders.filter((holder) => holder.cluster === null);
  if (links.clusters.length === 0 || loose.length === 0) return null;
  // From the balances, not the floored shares: 197 floors would lose up to 2%.
  const held = loose.reduce((sum, holder) => sum + holder.balance, 0n);
  const share = links.liveSupply > 0n ? (held * 10_000n) / links.liveSupply : 0n;
  return `${countWords(loose.length, "top holder", "top holders")} not linked ${loose.length === 1 ? "holds" : "hold"} ${bpsPercent(share)}`;
}

/** Sold share of what was bought, for the aligned column; past 100% (coins that arrived by transfer, then sold) it reads "100%+". */
export function soldText(bps: bigint | null): string {
  if (bps === null) return "\u2014";
  return bps > 10_000n ? "100%+" : bpsPercent(bps);
}

/** The detail's Sold fact: past 100% it says so in words. */
export function soldFact(bps: bigint | null): string {
  return bps !== null && bps > 10_000n ? "More than bought" : soldText(bps);
}
