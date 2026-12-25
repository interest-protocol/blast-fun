import { ObjectError, type SuiClientTypes } from "@mysten/sui/client";
import { HOLDER_HISTORY_WAIT_MS } from "@blast/core/modules/backend-api/holder-history.ts";
import { readCoinMarketSummary } from "@blast/core/modules/launchpad-contract/coin.ts";
import { readCoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { RoutedRead } from "@blast/core/modules/launchpad-contract/read.ts";
import type { V1Answer } from "@blast/core/modules/launchpad-contract/v1.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { readHoldersSnapshot, type HoldersSnapshotPage } from "#web/modules/launchpad-contract/browser-holders.ts";

/** How many of a coin's holders fill an airdrop. */
export type HolderCount = "50" | "100" | "all";

/** `readCoinLinks` answers a coin's 200 largest holders: a shorter answer is every holder. */
const LARGEST = 200;
/** The most holders "All" reads: 50 pages, one after the other. */
export const ALL_HOLDERS_MAX = 5_000;
const PAGE = 100;
const PASSES = 3;
/** Addresses in one node read, and the reads at once. */
const NODE_BATCH = 50;
const NODE_READS = 4;

/**
 * Wallets that hold a coin for others: blast-infra's list (`deploy/wallet-link-services.mainnet.toml`). The largest holders
 * arrive with this mark; the pages "All" reads do not, so the list is repeated here. A holder read that marks them lets this go.
 */
const SERVICES: ReadonlySet<string> = new Set([
  "0x818d6d7026632f82367a9ca2413a5bb28aeec2a1b8dedca919ef812577b4d0a2", // Blast treasury
  "0x0c87ff0fe06e7a32181cdca7f45f2eeaa81ec29aa9f825aeb3fcf24e2e0d60fe", // Blast gas pool
  "0x69002e1a31084536ae6850510e2ee304a55db7cf3b1486e33680970a0b67cbe5", // Blast operational worker
  "0x280d4510f7f669a67046d8e9eeb772f0a5eebdad65c90ab4d7dc818135c1603a", // Blast presale lifecycle worker
  "0x6c0bd3e93f303b550245a55e1d92245d1a8776bfe37e1083186686a148626dff", // Blast presale rewards worker
  "0x52e32b1799a165419a2cc012162dfc1779c454d64a1e503ef771e9c03bb2dcb2", // Blast launch rewards worker
  "0x88e0fc76c0a8682c01afe09dea541d364a537a7e81cdd790557acd974f6651e5", // Blast buyback worker
  "0x9f63425709069336fec108bd4ba69a8f3d23e8ab237311f3ce58ae2bb0ed4d7f", // Aggregator partner fee
  "0x0000000000000000000000000000000000000000000000000000000000000000", // Burn address (0x0)
  "0x000000000000000000000000000000000000000000000000000000000000dead", // Burn address
]);

export type CoinHolders = Readonly<{
  coinType: string;
  /** The largest holders in order, without the marked services. */
  largest: readonly string[];
  /** The services among them. */
  services: readonly string[];
  /** How many hold the coin; null when only its largest holders are known. */
  total: number | null;
  /** The launch whose pages hold every holder; null when `largest` is everyone, or nobody can say who the rest are. */
  launchId: string | null;
}>;

/** The answer, or null for a coin blast-infra does not follow. An old answer is no answer: these wallets get paid. */
function answered<T>(read: RoutedRead<V1Answer<T>>): T | null {
  if (read.status !== "unavailable" && read.data.kind === "refused" && read.data.httpStatus === 404 && read.data.error.code === "not_found") return null;
  if (read.status !== "fresh" || read.data.kind !== "answer" || read.provenance.network !== "mainnet") throw new Error("Holders unavailable");
  return read.data.value;
}

/** A coin's largest holders and what is known of the rest; null for a coin whose holders are not followed. */
export async function readCoinHolders(coinType: string, market: MarketDataDependencies): Promise<CoinHolders | null> {
  const links = answered(await readCoinLinks(coinType, { ...market, timeoutMs: HOLDER_HISTORY_WAIT_MS.page }));
  if (!links || links.holders.length === 0) return null;
  const serves = (holder: (typeof links.holders)[number]) => holder.service !== null || SERVICES.has(holder.address);
  const pays = links.holders.filter((holder) => !serves(holder));
  const known = {
    coinType,
    largest: pays.map((holder) => holder.address),
    services: links.holders.filter(serves).map((holder) => holder.address),
  };
  if (links.holders.length < LARGEST) return { ...known, total: pays.length, launchId: null };
  const coin = answered(await readCoinMarketSummary(coinType, market));
  const curve = coin?.pools.find((key) => key.startsWith("blast_curve:"));
  // No count means the history before some moment is missing, and with it holders nobody can name.
  if (!curve || !coin || coin.stats.holders === null) return { ...known, total: null, launchId: null };
  return { ...known, total: coin.stats.holders, launchId: curve.slice("blast_curve:".length) };
}

/**
 * Every holder, largest first, page after page. A trade between two pages can move a wallet past the place the next one
 * starts at, so a pass counts only when as many wallets
 * held the coin at every page, and it met that many with nobody twice.
 */
async function everyHolder(coinType: string, launchId: string, market: MarketDataDependencies, wanted: () => boolean): Promise<string[]> {
  for (let pass = 0; pass < PASSES; pass += 1) {
    const met: string[] = [];
    let cursor: string | null = null;
    let count = 0;
    let steady = true;
    do {
      if (!wanted()) throw new Error("Holders no longer wanted");
      const page: HoldersSnapshotPage | null = answered(await readHoldersSnapshot(coinType, launchId, { cursor, limit: String(PAGE) }, market));
      if (!page?.facts || page.snapshot.state !== "complete") throw new Error("Holders unavailable");
      const holds = Number(page.facts.holderCount);
      steady &&= cursor === null || holds === count;
      count = holds;
      met.push(...page.facts.holders.map((holder) => holder.address));
      cursor = page.facts.nextCursor;
    } while (steady && cursor !== null && met.length < ALL_HOLDERS_MAX + PAGE);
    if (steady && cursor === null && met.length === count && new Set(met).size === count) return met;
  }
  throw new Error("Holders kept changing");
}

type Node = Readonly<{ core: Readonly<{ getObjects: (options: { objectIds: string[] }) => Promise<Pick<SuiClientTypes.GetObjectsResponse, "objects">> }> }>;

/** The addresses that are no object on Sui: coins sent to a pool, a lock or any other object may never come out. */
async function walletsOnly(addresses: readonly string[], node: Node): Promise<string[]> {
  const batches = Array.from({ length: Math.ceil(addresses.length / NODE_BATCH) }, (_, at) => addresses.slice(at * NODE_BATCH, (at + 1) * NODE_BATCH));
  const wallets: string[] = [];
  for (let at = 0; at < batches.length; at += NODE_READS) {
    const answers = await Promise.all(batches.slice(at, at + NODE_READS).map(async (batch) => {
      const { objects } = await node.core.getObjects({ objectIds: [...batch] });
      if (objects.length !== batch.length) throw new Error("Holders could not be checked");
      return batch.filter((_, index) => {
        const object = objects[index];
        if (!(object instanceof Error)) return false;
        // Any other failure says nothing about the address, so nobody is paid on it.
        if (object instanceof ObjectError && object.reason === "notFound") return true;
        throw object;
      });
    }));
    wallets.push(...answers.flat());
  }
  return wallets;
}

/**
 * The wallets an airdrop to `count` of the coin's holders pays, largest first: no service, no object, and not the sender.
 * `wanted` false ends a long read between two pages.
 */
export async function holderWallets(holders: CoinHolders, count: HolderCount, sender: string | null, market: MarketDataDependencies, node: Node, wanted: () => boolean = () => true): Promise<string[]> {
  if (count === "all" && holders.total === null) throw new Error("Only the largest holders are known");
  const all = count === "all" && holders.launchId !== null;
  const from = all ? await everyHolder(holders.coinType, holders.launchId!, market, wanted) : holders.largest;
  const left = new Set([...holders.services, ...SERVICES, ...(sender ? [sender] : [])]);
  const wallets = await walletsOnly(from.filter((address) => !left.has(address)), node);
  return count === "all" ? wallets : wallets.slice(0, Number(count));
}
