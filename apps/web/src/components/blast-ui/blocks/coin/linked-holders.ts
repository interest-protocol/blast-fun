import type { CoinDistributions } from "@blast/core/modules/launchpad-contract/distributions.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder, MediumGroup, MediumRelation } from "@blast/core/modules/launchpad-contract/links.ts";
import { countWords, NO_VALUE } from "@blast/core/web/format.ts";

import { shareText } from "../home/coin-stats.ts";
import { FEW_HOLDERS, type CoinRiskFact } from "./coin-risk-card.ts";
import { share } from "./distribution-model.ts";
import { burnAddress, bundleShares } from "./wallet-connections.ts";
import { SERVICE_LABELS } from "./service-wallets.ts";

/**
 * The verdict on a coin's possibly linked holders, in words and bands. The largest group's share
 * leads: the map includes one-off transfers. Bundle separates those from repeated or coordinated activity.
 */

/** Bands on the largest group's share of supply, in basis points: low under 5%, medium under 15%, high at or above. */
export const LINKED_BANDS = [500n, 1_500n] as const;
export type LinkedState = "ok" | "watch" | "risk";

/** The links read as a screen hands it to the blocks: the answer, or where it stands. */
export type LinksRead = Readonly<{
  mainnet?: boolean;
  distributions?: Readonly<{ coin: string; active?: boolean; snapshot: CoinDistributions | null; failed: boolean; pending: boolean; retry: () => void }>;
  links: CoinLinks | null; updatedAt: number | null; pending: boolean; failed: boolean; retry: () => void;
  /** The engine does not cover this coin (a presale coin with no Blast launch): nothing to retry. */
  uncovered?: boolean;
  /** Fewer than `FEW_HOLDERS` hold the coin now (`withFewHolders`), whatever this read listed a minute ago. */
  fewHolders?: true;
  /** SuiNS names of the linked wallets and the dev the screen resolved (on-chain only), by address. */
  names?: ReadonlyMap<string, string>;
  /** The coin's creator, tagged DEV on the map; null when unknown. */
  dev?: string | null;
}>;

export type LinkedUnits = Readonly<{ mainnet?: boolean; symbol: string; decimals: number | null; iconUrl?: string | null; circulating?: bigint | string }>;

/** Use the coin page’s existing circulating supply only for display. Never infer it from the top wallets. */
export function withMapSupply(links: CoinLinks, circulating: LinkedUnits["circulating"]): CoinLinks {
  if (links.balanceHistory !== "snapshot" || links.liveSupply !== 0n || !circulating || !/^[1-9]\d{0,19}$/.test(String(circulating))) return links;
  const liveSupply = BigInt(circulating);
  if (liveSupply > (1n << 64n) - 1n || liveSupply < links.holders.reduce((sum, holder) => sum + holder.balance, 0n)) return links;
  const portion = <T extends { balance: bigint }>(row: T) => ({ ...row, shareBps: row.balance * 10_000n / liveSupply });
  const held = links.clusters.reduce((sum, group) => sum + group.balance, 0n);
  return {
    ...links, liveSupply, holders: links.holders.map(portion), clusters: links.clusters.map(portion),
    mediumGroups: links.mediumGroups.map(portion), linkedShareBps: held * 10_000n / liveSupply,
    // The full set of possible members can be truncated on the wire.
    possibleShareBps: null, serviceShareBps: null,
  };
}

/** Only links inside this group can explain why these wallets appear together. */
export function groupEvidence(links: CoinLinks, cluster: HolderCluster) {
  const members = new Set(cluster.members);
  return links.links.filter(link => members.has(link.from) && members.has(link.to))
    .sort((a, b) => (b.last.timestampMs ?? -1) - (a.last.timestampMs ?? -1));
}

/** First funding outside this group is context, never evidence of another member.
 * isHolder describes the mapped set only. It cannot establish a zero balance. */
export function outsideFunding(links: CoinLinks, members: readonly string[]) {
  const inside = new Set(members);
  return links.holders.flatMap(holder => {
    const source = holder.funder;
    if (!source || holder.service || burnAddress(source.address) || !inside.has(holder.address) || inside.has(source.address)) return [];
    const service = source.service ?? links.holders.find(other => other.address === source.address)?.service;
    return [{ holder, from: source.address, to: holder.address, service, source }];
  });
}

/** Only draw a directional pair for a receipt between the two holders themselves. */
export function directReceipt(group: MediumGroup, links: CoinLinks): HolderLink | undefined {
  if (!directPair(group)) return;
  const members = new Set(group.members);
  const known = new Set(links.holders.filter(holder => !holder.service && !burnAddress(holder.address)).map(holder => holder.address));
  if (!group.members.every(address => known.has(address))) return;
  const leg = group.proofs.find(item => item.from !== item.to && members.has(item.from) && members.has(item.to));
  if (!leg) return;
  return { kind: "transfer", from: leg.from, to: leg.to, coinType: leg.coinType, amount: leg.amount, count: 1, first: leg, last: leg };
}

/** A transfer within a group is incoming or outgoing only from one wallet's perspective. */
export function memberDirection(link: HolderLink, address?: string) {
  if (!address) return "Within group";
  if (link.from === address) return "Out";
  if (link.to === address) return "In";
  return null;
}

/** The group holding the most, or null with none. */
export function largestCluster(links: CoinLinks): HolderCluster | null {
  return links.clusters.reduce<HolderCluster | null>((top, cluster) => (top === null || cluster.balance > top.balance ? cluster : top), null);
}

export function linkedState(links: CoinLinks): LinkedState {
  const share = bundleShares(links)[0] ?? 0n;
  return share < LINKED_BANDS[0] ? "ok" : share < LINKED_BANDS[1] ? "watch" : "risk";
}

/**
 * The Checks row's band, or why it has none: the panel's verdict waits while the read is in flight
 * ("loading"). Before the row has come into view there is no read and no band; the verdict sits in
 * the same card, so by the time anyone sees it the read has started. "none" is an answer with nothing
 * to band, so nobody waits on it.
 */
export function linkedCheckState(read: LinksRead): LinkedState | "loading" | "failed" | "none" | undefined {
  // No holder history or no holders: nothing to band, so no row and the verdict ignores it.
  if (read.links) return bundleAnswered(read) ? linkedState(read.links) : "none";
  // A coin the read does not cover never gets this check: the level stands on the rest. A failed
  // read might still answer, so the level waits for it unless another check is already High.
  if (read.uncovered) return "none";
  if (read.failed) return "failed";
  return read.pending ? "loading" : undefined;
}

/** The Bundle check's answer: "Yes" with the largest group's share once that reaches the first band, else "No". The map lists smaller groups. */
export function linkedFigure(links: CoinLinks): string {
  if (links.balanceHistory === "none" || links.balanceHistory === "snapshot") return NO_VALUE;
  const top = bundleShares(links)[0] ?? 0n;
  return top >= LINKED_BANDS[0] ? `Yes · ${shareText(Number(top))}` : "No";
}

/**
 * Whether the Bundle check has anything to judge: holder history, and enough holders. With almost
 * nobody holding a coin there are no wallets to link, so "No" would answer a question nobody asked.
 */
export function bundleAnswered({ links, fewHolders }: Pick<LinksRead, "links" | "fewHolders">): boolean {
  if (!links || links.balanceHistory === "none" || links.balanceHistory === "snapshot" || !links.holders.length) return false;
  // Partial evidence, or a handful of holders, can establish a positive finding but cannot rule one out.
  if (links.linksOmitted || links.mediumGroupsOmitted || fewHolders || links.holders.length < FEW_HOLDERS) return linkedState(links) !== "ok";
  return true;
}

/** The read beside the coin's own holder count, which is newer: this one is kept for a minute. */
export function withFewHolders(read: LinksRead, few: boolean): LinksRead {
  return few ? { ...read, fewHolders: true } : read;
}

/**
 * The Bundle check as a short fact, in its band's colour. Without an answer there is no fact, never a
 * "No": the read is on its way, failed, does not cover the coin or has no history to judge.
 */
export function bundleFact(read: LinksRead): CoinRiskFact | null {
  const { links } = read;
  if (!links || !bundleAnswered(read)) return null;
  return { label: "Bundle", value: linkedFigure(links), state: linkedState(links) };
}

/** Under the figure: what it is ("largest of 3 groups"), the largest group when it is too small for a "Yes", or the coverage when there is none. */
export function linkedDetail(links: CoinLinks): string {
  if (links.balanceHistory === "snapshot") return "Wallet evidence only";
  if (links.balanceHistory === "none") return "no history";
  const shares = bundleShares(links);
  const top = shares[0];
  if (top === undefined) {
    if (reading(links)) return "reading history";
    if (links.clusters.length || hasTies(links)) return "weak connections only";
    return links.holders.length === 1 ? "the only holder" : `top ${links.holders.length} holders`;
  }
  if (links.linksOmitted || links.mediumGroupsOmitted) return "limited receipts";
  if (top < LINKED_BANDS[0]) return `largest group ${shareText(Math.max(1, Number(top)))}`;
  return shares.length === 1 ? "connected wallets" : `largest of ${countWords(shares.length, "group", "groups")}`;
}

export function allGroupsShare(links: CoinLinks): string {
  const balance = links.clusters.reduce((sum, group) => sum + group.balance, 0n);
  return share(balance, links.liveSupply);
}

function snapshotHeadline(links: CoinLinks, top: HolderCluster | null): string {
  if (top) return links.liveSupply > 0n
    ? `Largest linked group holds ${share(top.balance, links.liveSupply)}`
    : `${countWords(top.members.length, "wallet", "wallets")} in the largest linked group`;
  if (hasTies(links)) return "Connections found";
  if (!links.history || links.history.complete + links.history.partial === 0) return "Wallet history unavailable";
  return "No links found in available receipts";
}

/** The whole verdict in words, for names and the map's label. */
export function linkedHeadline(links: CoinLinks): string {
  const top = largestCluster(links);
  if (links.balanceHistory === "snapshot") return snapshotHeadline(links, top);
  if (!top) {
    if (links.balanceHistory === "none") return "No holder history for this presale";
    if (links.holders.length === 0) return "No holders yet";
    if (bundleShares(links).length) return "Repeated transfers found";
    const kind = hasTies(links) ? "strong " : "";
    return `No ${kind}links found${reading(links) ? " yet" : ""} among the top ${links.holders.length} holders`;
  }
  const all = links.clusters.length > 1 ? `; ${links.clusters.length} groups hold ${allGroupsShare(links)} in all` : "";
  return `Largest group holds ${share(top.balance, links.liveSupply)} of supply${all}`;
}

/**
 * The top holders with no tie at all, and what they hold together: "64 top holders with no ties hold 47.3%".
 * Services and wallets in a weaker tie are left out: neither is "no ties". Silent when the answer left ties out:
 * a wallet with none listed may have one.
 */
export function unlinkedLine(links: CoinLinks): string | null {
  if (links.mediumGroupsOmitted > 0 || links.balanceHistory === "snapshot") return null;
  const tied = new Set(links.mediumGroups.flatMap((group) => group.members));
  const loose = links.holders.filter((holder) => holder.cluster === null && holder.service === null && !tied.has(holder.address));
  if (loose.length === 0 || links.balanceHistory === "none") return null;
  // From the balances, not the floored shares: 197 floors would lose up to 2%.
  const held = loose.reduce((sum, holder) => sum + holder.balance, 0n);
  const total = share(held, links.liveSupply);
  const verb = loose.length === 1 ? "holds" : "hold";
  // With nothing linked the headline already says so: what the holders hold, and the largest of them.
  if (links.clusters.length === 0 && links.mediumGroups.length === 0) {
    const largest = loose.reduce((top, holder) => (holder.balance > top.balance ? holder : top));
    // Services (pools, exchanges) are listed but not counted here: say so when any were left out.
    const aside = loose.length < links.holders.length ? ", services aside," : "";
    return `${countWords(loose.length, "top holder", "top holders")}${aside} ${verb} ${total}${loose.length > 1 ? `, the largest ${share(largest.balance, links.liveSupply)}` : ""}`;
  }
  return `${countWords(loose.length, "top holder", "top holders")} with no ties ${verb} ${total}`;
}

/** The engine is still reading the mapped holders' wallet history: links found so far are not the whole picture. */
export function reading(links: CoinLinks): boolean {
  return links.history !== null && links.history.watched > 0 && links.history.pending > 0;
}

const HOUR_MS = 3_600_000;

/**
 * How far the wallet history behind the evidence goes, only when it matters: "Wallet history: 140 of 187 read"
 * while the crawl runs, "Wallet history from 2d ago" once its oldest read is over a day and a half old
 * (it refreshes about daily). Measured from the answer's own time, so the server and browser agree.
 */
export function historyLine(links: CoinLinks): string | null {
  const { history } = links;
  if (links.balanceHistory === "snapshot") {
    const read = history ? history.complete + history.partial : 0;
    const partial = history?.partial ? ` · ${history.partial} partial` : "";
    const hours = history?.asOfMs == null ? 0 : (links.timestampMs - history.asOfMs) / HOUR_MS;
    const age = hours < 36 ? "" : ` · Oldest read ${Math.floor(hours / 24)}d ago`;
    return `Wallets read ${read} of ${links.holders.length}${partial}${age} · No balance history`;
  }
  if (history === null || history.watched === 0) return null;
  if (history.pending > 0) return `Wallet history: ${history.complete + history.partial} of ${history.watched} read`;
  if (history.asOfMs === null) return null;
  const hours = Math.floor((links.timestampMs - history.asOfMs) / HOUR_MS);
  return hours < 36 ? null : `Wallet history from ${Math.floor(hours / 24)}d ago`;
}

/** A service holder's line: what it is, and that groups leave it out by rule (not a finding). */
export function serviceStatus(holder: LinkedHolder): string | null {
  return holder.service ? `${SERVICE_LABELS[holder.service.kind]} wallet, left out of groups` : null;
}

/** A weaker tie's row label. */
const RELATION_LABELS: Readonly<Record<MediumRelation, string>> = {
  same_funder: "Same funder", received_from: "Same sender", sent_to: "Same receiver", pass_through: "Through one wallet",
  one_way_transfer: "Direct send", unvalued_transfer: "Direct send", busy_holder: "Busy wallet",
};

// Two direct transfer categories can describe the same pair. Keep the
// receipts together without changing ownership grades or adding shares.
function directPair(group: MediumGroup): boolean {
  return group.members.length === 2 && (group.relation === "one_way_transfer" || group.relation === "unvalued_transfer");
}

export function sentBothWays(group: MediumGroup): boolean {
  if (!directPair(group)) return false;
  const [a, b] = group.members;
  return group.proofs.some((leg) => leg.from === a && leg.to === b)
    && group.proofs.some((leg) => leg.from === b && leg.to === a);
}

export function tieLabel(group: MediumGroup): string {
  return sentBothWays(group) ? "Both sent" : RELATION_LABELS[group.relation];
}

/** A weaker tie held across refreshes (ids are per answer): its relation, wallet and members. */
export function mediumKey(group: MediumGroup): string {
  const members = [...group.members].sort();
  return directPair(group) ? ["pair", ...members].join("|") : [group.relation, group.via ?? "", ...members].join("|");
}

function combinePair(prior: MediumGroup, group: MediumGroup): MediumGroup {
  const primary = group.relation === "one_way_transfer" ? group : prior;
  return {
    ...primary, id: Math.min(group.id, prior.id), coinType: null,
    proofs: [...prior.proofs, ...group.proofs].sort((a, b) => a.timestampMs - b.timestampMs),
  };
}

const PROOF_SHOWN = 10;

/**
 * Weaker ties as shown, the largest first. The engine sends a busy wallet as one group per neighbour;
 * they read as one tie around that wallet (the union of its neighbours, their legs as examples).
 * Shares overlap across ties, so they are never summed.
 */
export function sortedMedium(links: CoinLinks): MediumGroup[] {
  const balances = new Map(links.holders.map((holder) => [holder.address, holder.balance]));
  const pairs = new Map<string, MediumGroup>();
  const hubs = new Map<string, MediumGroup>();
  const rest: MediumGroup[] = [];
  for (const group of links.mediumGroups) {
    if (directPair(group)) {
      const key = mediumKey(group);
      const prior = pairs.get(key);
      pairs.set(key, prior ? combinePair(prior, group) : group);
      continue;
    }
    if (group.relation !== "busy_holder" || group.via === null) {
      rest.push(group);
      continue;
    }
    const seen = hubs.get(group.via);
    if (!seen) {
      hubs.set(group.via, group);
      continue;
    }
    const members = [...new Set([...seen.members, ...group.members])];
    const balance = members.reduce((sum, member) => sum + (balances.get(member) ?? 0n), 0n);
    hubs.set(group.via, {
      ...seen, id: Math.min(seen.id, group.id), members, balance,
      shareBps: links.liveSupply > 0n ? (balance * 10_000n) / links.liveSupply : 0n,
      proofs: [...seen.proofs, ...group.proofs].slice(0, PROOF_SHOWN),
    });
  }
  return [...rest, ...pairs.values(), ...hubs.values()].sort((a, b) => (a.shareBps === b.shareBps ? a.id - b.id : a.shareBps > b.shareBps ? -1 : 1));
}

/** Weaker ties exist, listed or left out of the answer. */
export function hasTies(links: CoinLinks): boolean {
  return links.mediumGroups.length + links.mediumGroupsOmitted > 0;
}

/** A list's label with its count: "Evidence · 5", "Evidence · 5+" when the answer left some out, "Evidence" when it left out all. */
export function countLabel(name: string, listed: number, omitted: number): string {
  if (omitted === 0) return `${name} · ${listed}`;
  return listed === 0 ? name : `${name} · ${listed}+`;
}

/** Under a group's evidence when the answer left links out; its count is the whole answer's, so none is given here. */
export function evidenceNote(listed: number, omitted: number): string | null {
  if (omitted === 0) return null;
  return listed === 0 ? "The links for this group are not shown." : "Some of this group’s links may not be shown.";
}

/** A wallet with no tie listed. The answer's clusters are always whole, so "no strong link" holds even when ties were left out. */
export function unlinkedStatus(links: CoinLinks): string {
  if (links.balanceHistory === "snapshot") {
    if (!links.history || links.history.complete + links.history.partial === 0) return "Wallet history unavailable";
    return links.mediumGroupsOmitted > 0 ? "No strong link in the available receipts" : "No link in the available receipts";
  }
  if (links.balanceHistory === "none") return "No transfer history to read";
  return `${links.mediumGroupsOmitted > 0 ? "No strong link" : "Not linked"} to another top-${links.holders.length} holder`;
}

/** The head of the weaker ties list: "Including other ties, up to 6.05% across 14 wallets". */
export function possibleLine(links: CoinLinks): string | null {
  if (links.possibleShareBps === null || links.possibleShareBps <= links.linkedShareBps) return null;
  const wallets = links.possibleWallets === null ? "" : ` across ${countWords(links.possibleWallets, "wallet", "wallets")}`;
  return `Including other ties, up to ${bpsPercent(links.possibleShareBps)}${wallets}`;
}

/** Sold share of what was bought, for the aligned column; past 100% (coins that arrived by transfer, then sold) it reads "100%+". */
export function soldText(bps: bigint | null): string {
  if (bps === null) return "\u2014";
  return bps > 10_000n ? "100%+" : bpsPercent(bps);
}

/** The detail's Sold fact: past 100% it says so in words. */
export function soldFact(bps: bigint | null): string {
  return bps !== null && bps > 10_000n ? "more than bought" : soldText(bps);
}
