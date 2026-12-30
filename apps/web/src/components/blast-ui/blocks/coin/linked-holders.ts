import type { CoinDistributions } from "@blast/core/modules/launchpad-contract/distributions.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder, LinkHistory, MediumGroup, MediumRelation } from "@blast/core/modules/launchpad-contract/links.ts";
import { atomsValue, countWords, NO_VALUE, shortQty } from "@blast/core/web/format.ts";

import { shareText } from "../home/coin-stats.ts";
import { FEW_HOLDERS, type CoinRiskFact } from "./coin-risk-card.ts";
import { share } from "./distribution-model.ts";
import type { MapDays } from "./map-days.ts";
import type { SupplyPart } from "./SupplySplit.tsx";
import { bundles, burnAddress } from "./wallet-connections.ts";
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
  /** The answer is too old to say that there is no bundle: one may have formed since. */
  expired?: boolean;
  /** Asked again after a failure, with no answer yet. */
  retrying?: boolean;
  /** Fewer than `FEW_HOLDERS` hold the coin now (`withFewHolders`), whatever this read listed a minute ago. */
  fewHolders?: true;
  /** SuiNS names of the linked wallets and the dev the screen resolved (on-chain only), by address. */
  names?: ReadonlyMap<string, string>;
  /** The coin's creator, tagged DEV on the map; null when unknown. */
  dev?: string | null;
  /** The past days the map can show; absent for a coin with none. */
  days?: MapDays;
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
  const [top] = bundles(links);
  const share = top && links.liveSupply > 0n ? top.balance * 10_000n / links.liveSupply : 0n;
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
  if (read.links) return bundleAnswered(read) ? linkedState(read.links) : bundleShown(read) && lapsed(read) ? "failed" : "none";
  // A coin the read does not cover never gets this check: the level stands on the rest. A failed
  // read might still answer, so the level waits for it unless another check is already High.
  if (read.uncovered) return "none";
  // Asking again after a failure is no first load: the word on screen stays until an answer.
  if (read.failed || read.retrying) return "failed";
  return read.pending ? "loading" : undefined;
}

/**
 * The Bundle check's words: "Yes" with the largest group's share once that reaches the first band, "No" when every
 * group found is smaller, "None found" with no group. An answer that cannot rule one out says "so far", and one whose
 * supply is unknown counts the wallets, since no share exists. The map lists smaller groups. `takenBack`: `lapsed`.
 */
export function linkedFigure(links: CoinLinks, takenBack = false): string {
  if (takenBack || !bundleJudged(links)) return NO_VALUE;
  const [top] = bundles(links);
  if (top && links.liveSupply === 0n) return countWords(top.wallets, "wallet", "wallets");
  const held = top && bundleShare(top.balance, links.liveSupply);
  if (!settled(links)) return reading(links) ? NO_VALUE : `${held ?? "None"} so far`;
  if (!held) return "None found";
  return linkedState(links) === "ok" ? "No" : `Yes · ${held}`;
}

/** Read only with a known supply: a group found is never 0%. */
function bundleShare(balance: bigint, supply: bigint) {
  return shareText(balance > 0n ? Math.max(1, Number(balance * 10_000n / supply)) : 0);
}

/** Holder history, and at least one holder: a coin nobody holds has no wallets to link. */
function bundleJudged(links: CoinLinks): boolean {
  return links.balanceHistory !== "none" && links.balanceHistory !== "snapshot" && links.holders.length > 0;
}

/** What this answer could not read may still tie wallets together: history waiting or partly out of reach, or rows left
 * out to bound the answer. It can find a group. It can never rule one out. */
export function unfinished({ history, linksOmitted, mediumGroupsOmitted }: CoinLinks): boolean {
  return linksOmitted + mediumGroupsOmitted > 0 || (history !== null && history.pending + history.partial > 0);
}

/** Whether what was read gives a verdict: a group in a band, or a whole read that found none. */
function settled(links: CoinLinks): boolean {
  // A group whose share nobody knows sits in no band.
  if (links.liveSupply === 0n && bundles(links).length > 0) return false;
  return !unfinished(links) || linkedState(links) !== "ok";
}

type BundleRead = Pick<LinksRead, "links" | "fewHolders"> & Partial<Pick<LinksRead, "failed" | "expired">>;

/**
 * Whether the Bundle check has anything to say: holder history, and enough holders. A handful can prove a
 * bundle and never rule one out: with almost nobody holding a coin there are no wallets to link, so "No"
 * would answer a question nobody asked.
 */
export function bundleShown({ links, fewHolders }: BundleRead): boolean {
  if (!links || !bundleJudged(links)) return false;
  return (!fewHolders && links.holders.length >= FEW_HOLDERS) || linkedState(links) !== "ok";
}

/** An answer that is old, or whose refresh failed, still names the group it found. It no longer says that there is none. */
export function lapsed({ links, failed, expired }: BundleRead): boolean {
  return links !== null && Boolean(failed || expired) && linkedState(links) === "ok";
}

/** Whether the Bundle check has a verdict. */
export function bundleAnswered(read: BundleRead): boolean {
  return read.links !== null && bundleShown(read) && settled(read.links) && !lapsed(read);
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

/** The oldest payments of a very busy wallet are out of reach, so a link behind them can be missing for good. */
const LINKS_MAY_BE_MISSING = "May miss links";

/** What the read behind a "no linked groups" can say: that it found none, that it found none yet, or nothing at all. */
export function noGroups(links: CoinLinks): Readonly<{ found: string; note: string }> {
  const { balanceHistory, history, holders } = links;
  if (balanceHistory === "none") return { found: "Unknown", note: "No history for this presale" };
  if (!holders.length) return { found: "None", note: "No holders yet" };
  if (history ? history.complete + history.partial === 0 : balanceHistory === "snapshot") return { found: "Unknown", note: history?.pending ? readProgress(history) : "Wallet history unavailable" };
  if (unfinished(links)) return { found: "None so far", note: howFar(links) };
  return balanceHistory === "snapshot" ? { found: "None found", note: "In available receipts" } : { found: "None", note: `Top ${holders.length} holders checked` };
}

/** What a map with groups cannot rule out, or null when the whole read is in. */
export function groupsCaveat(links: CoinLinks): string | null {
  return unfinished(links) ? howFar(links) : links.balanceHistory === "snapshot" ? WALLET_EVIDENCE : null;
}

const WALLET_EVIDENCE = "Wallet evidence only";

/** What an answer that is not whole means for the trader: how far the read is, or that it cannot see every link. */
function howFar({ history }: CoinLinks): string {
  return history?.pending ? readProgress(history) : LINKS_MAY_BE_MISSING;
}

/** Under the figure: what it is ("largest of 3 groups"), what a group too small for a "Yes" holds, or how much was read when that is not all.
 * The map's largest group also counts one-off transfers, so a smaller figure here never calls itself that. */
export function linkedDetail(links: CoinLinks, takenBack = false): string {
  if (takenBack) return "last check is out of date";
  if (links.balanceHistory === "snapshot") return WALLET_EVIDENCE;
  if (links.balanceHistory === "none") return "no history";
  const found = bundles(links);
  const [top] = found;
  if (top && links.liveSupply === 0n) return "connected wallets, supply unknown";
  if (!settled(links) || links.linksOmitted || links.mediumGroupsOmitted) return howFar(links);
  if (!top) {
    if (links.clusters.length || hasTies(links)) return "weak connections only";
    return links.holders.length === 1 ? "the only holder" : `top ${links.holders.length} holders`;
  }
  if (linkedState(links) === "ok") return `connected wallets hold ${bundleShare(top.balance, links.liveSupply)}`;
  return found.length === 1 ? "connected wallets" : `largest of ${countWords(found.length, "group", "groups")}`;
}

function allGroupsShare(links: CoinLinks): string {
  const balance = links.clusters.reduce((sum, group) => sum + group.balance, 0n);
  return share(balance, links.liveSupply);
}

/** With no known supply a share would be a dash, so the group is named by its size. */
const groupSize = (group: HolderCluster) => `${countWords(group.members.length, "wallet", "wallets")} in the largest linked group`;

function snapshotHeadline(links: CoinLinks, top: HolderCluster | null): string {
  if (top) return links.liveSupply > 0n ? `Largest linked group holds ${share(top.balance, links.liveSupply)}` : groupSize(top);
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
    const what = hasTies(links) ? "linked groups" : "links";
    return `No ${what} found${unfinished(links) ? " so far" : ""} among the top ${links.holders.length} holders`;
  }
  if (links.liveSupply === 0n) return groupSize(top);
  const all = links.clusters.length > 1 ? `; ${links.clusters.length} groups hold ${allGroupsShare(links)} in all` : "";
  return `Largest linked group holds ${share(top.balance, links.liveSupply)} of supply${all}`;
}

/** A figure under one keeps two digits; the rest are short. */
export const smallQty = (value: number) => (value >= 1 ? shortQty(value) : value.toLocaleString("en-US", { maximumSignificantDigits: 2 }));

export function balanceText(balance: bigint, units: LinkedUnits): string {
  const amount = units.decimals === null ? null : atomsValue(balance, units.decimals);
  if (amount === null) return NO_VALUE;
  return amount > 0 && amount < 0.0001 ? "<0.0001" : smallQty(amount);
}

/** What a wallet or group holds: its share of supply, or its coins while the supply is unknown. */
export function heldText(balance: bigint, { liveSupply }: CoinLinks, units: LinkedUnits): string {
  return liveSupply > 0n ? share(balance, liveSupply) : balanceText(balance, units);
}

/** The lit part of a group's ring, in percent: what it still has of what it bought. Null when no purchase is known. */
export function keptShare(soldBps: bigint | null): number | null {
  return soldBps === null ? null : Math.max(0, 10_000 - Number(soldBps)) / 100;
}

/**
 * The first read: how much the largest group holds, then how much of its buys it already sold. One owner
 * holding 18% is the risk, not three unrelated groups summed. Empty when nothing is grouped.
 */
export function headlineFigures(links: CoinLinks, units: LinkedUnits) {
  const top = largestCluster(links);
  if (!top) return [];
  return [
    { label: "Largest linked group", held: heldText(top.balance, links, units), unit: links.liveSupply > 0n ? null : units.symbol },
    ...top.soldBps === null ? [] : [{ label: "Sold of buys", held: soldText(top.soldBps), unit: null }],
  ];
}

const PPM = 1_000_000n;

/**
 * The whole supply, split the way the map colours it: each group, the services, the other top holders and
 * everyone else. Null while the supply is unknown.
 */
export function supplySplit(links: CoinLinks, series: ReadonlyMap<number, string>) {
  const { liveSupply: supply, holders } = links;
  if (supply === 0n || !holders.length) return null;
  const sum = (rows: readonly { balance: bigint }[]) => rows.reduce((total, row) => total + row.balance, 0n);
  const groups = [...links.clusters].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : a.id - b.id));
  const grouped = sum(groups);
  const top = sum(holders);
  const services = sum(holders.filter(holder => holder.service));
  const others = top - services - grouped;
  const rest = supply > top ? supply - top : 0n;
  const percent = (value: bigint) => Number(value * PPM / supply) / 10_000;
  const aside = grouped > 0n || services > 0n ? "Other top" : "Top";
  return {
    parts: [
      ...groups.flatMap(group => {
        const tone = series.get(group.id);
        return tone && tone !== "rest" ? [{ percent: percent(group.balance), tone: tone as SupplyPart["tone"] }] : [];
      }),
      // The smaller groups share one silver, so they read as one part instead of a comb of slivers.
      { percent: percent(sum(groups.filter(group => (series.get(group.id) ?? "rest") === "rest"))), tone: "rest" },
      { percent: percent(others), tone: "other" },
      { percent: percent(services), tone: "service" },
      { percent: percent(rest), tone: "none" },
    ] satisfies SupplyPart[],
    keys: ([
      // One group's share is already the headline.
      { tones: [...new Set(groups.map(group => (series.get(group.id) ?? "rest") as SupplyPart["tone"]))].filter(tone => tone !== "rest"),
        label: `${groups.length} groups`, value: groups.length > 1 ? grouped : 0n },
      { tones: ["other"], label: `${aside} ${holders.length}`, value: others },
      { tones: ["service"], label: "Services", value: services },
      { tones: ["none"], label: "Rest", value: rest },
    ] satisfies { tones: SupplyPart["tone"][]; label: string; value: bigint }[]).filter(({ value }) => value > 0n)
      .map(({ tones, label, value }) => ({ tones, label, held: share(value, supply) })),
  };
}

/** Some mapped holders' wallet history is unread: links found so far are not the whole picture. */
function reading(links: CoinLinks): boolean {
  return links.history !== null && links.history.pending > 0;
}

/** "147 of 200 wallets read": `watched` leaves out the wallets still waiting, so the whole is counted here. */
function readProgress({ complete, partial, pending }: LinkHistory): string {
  const read = complete + partial;
  return `${read} of ${countWords(read + pending, "wallet", "wallets")} read`;
}

const HOUR_MS = 3_600_000;

/**
 * How far the wallet history behind the evidence goes, only when it matters: "140 of 187 wallets read"
 * while the crawl runs, "Wallets read 2d ago" once its oldest read is over a day and a half old
 * (it refreshes about daily). Measured from the answer's own time, so the server and browser agree.
 */
export function historyLine(links: CoinLinks): string | null {
  const { history } = links;
  if (history === null) return null;
  if (history.pending > 0) return readProgress(history);
  const hours = history.asOfMs === null ? 0 : Math.floor((links.timestampMs - history.asOfMs) / HOUR_MS);
  const age = hours < 36 ? null : `${Math.floor(hours / 24)}d ago`;
  if (!history.partial) return age && `Wallets read ${age}`;
  // Short, to share a phone's line with the map's age: a second line would move the slider under the finger.
  return age ? `${LINKS_MAY_BE_MISSING} · ${age}` : LINKS_MAY_BE_MISSING;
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

/** Two direct transfer categories can describe the same pair. Keep the
 * receipts together without changing ownership grades or adding shares. */
const DIRECT: ReadonlySet<MediumRelation> = new Set(["one_way_transfer", "unvalued_transfer"]);
function directPair(group: MediumGroup): boolean {
  return group.members.length === 2 && DIRECT.has(group.relation);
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

/** What a weaker tie is, across refreshes and in shared links (ids are per answer): its relation, the wallet in the middle
 * and every member. A busy wallet is one tie however its neighbours change. */
export function mediumKey(group: MediumGroup): string {
  const { relation, via } = group;
  if (relation === "busy_holder" && via) return [relation, via].join(".");
  const members = [...group.members].sort();
  return (directPair(group) ? ["pair", ...members] : [relation, ...(via ? [via] : []), ...members]).join(".");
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

const KIND_REASON: Record<HolderLink["kind"], string> = {
  asset_transfer: "paid each other", transfer: "moved this coin between them", sent_for: "bought for another wallet",
  funded: "sent another its first SUI", gas: "paid another’s gas", sponsored: "paid another’s gas",
};

/** Why these wallets count as one group: "Grouped because members paid each other and paid another’s gas." */
export function groupReason(evidence: readonly HolderLink[]): string {
  const reasons = [...new Set((Object.keys(KIND_REASON) as HolderLink["kind"][])
    .filter(kind => evidence.some(link => link.kind === kind)).map(kind => KIND_REASON[kind]))];
  if (!reasons.length) return "The payments behind this group are not listed.";
  const last = reasons.pop()!;
  return `Grouped because members ${reasons.length ? reasons.join(", ") + " and " + last : last}.`;
}

/** A list's label with its count: "Evidence · 5", "Evidence · 5+" when the answer left some out, "Evidence" when it left out all. */
export function countLabel(name: string, listed: number, omitted: number): string {
  if (omitted === 0) return `${name} · ${listed}`;
  return listed === 0 ? name : `${name} · ${listed}+`;
}

/** The head of the weaker ties list: "Up to 6.05% may be linked, across 14 wallets". */
export function possibleLine(links: CoinLinks): string | null {
  if (links.possibleShareBps === null || links.possibleShareBps <= links.linkedShareBps) return null;
  const wallets = links.possibleWallets === null ? "" : `, across ${countWords(links.possibleWallets, "wallet", "wallets")}`;
  return `Up to ${bpsPercent(links.possibleShareBps)} may be linked${wallets}`;
}

/** Sold share of what was bought, for the aligned column; past 100% (coins that arrived by transfer, then sold) it reads "100%+". */
export function soldText(bps: bigint | null): string {
  if (bps === null) return "\u2014";
  return bps > 10_000n ? "100%+" : bpsPercent(bps);
}
