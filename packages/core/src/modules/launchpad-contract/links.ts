import { z } from "zod";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { ContractViolation, contractObject, contractValue, listSchema, matchesSchema, parseAtomic, parseCount } from "./decimal.ts";
import type { RoutedRead } from "./read.ts";
import { readV1, type V1Answer } from "./v1.ts";

/**
 * Possibly linked holders of a coin: blast-infra's `GET /v1/coins/{coin_type}/links`
 * (its docs/api.md). The coin's largest holders (at most 200, never `0x0` or an
 * object), the evidence between pairs of them, and the clusters that evidence
 * joins. Evidence, never proof: every surface says "possibly one owner".
 *
 * - `transfer`: `from`'s balance fell and `to`'s rose in one transaction.
 * - `sent_for`: `from` sent a transaction that raised `to`'s balance without
 *   spending its own.
 * - `gas`: `from` paid the gas of `to`'s transaction.
 *
 * Shares are of live supply, floored, in basis points. A link's proof names
 * its checkpoint and position; its digest is null for a plain transfer no
 * Blast package took part in.
 */

export const LINK_KINDS = ["transfer", "sent_for", "gas"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export type LinkedHolder = Readonly<{
  address: string;
  balance: bigint;
  shareBps: bigint;
  /** Index into `clusters`; null when linked to no other mapped holder. */
  cluster: number | null;
  /** The bundle check flagged this wallet at launch. */
  bundled: boolean;
}>;

/** Where a link was seen. `timestampMs` is the checkpoint's time, when the engine sends it (optional, so it can be added without breaking this reader). */
export type LinkProof = Readonly<{ digest: string | null; checkpoint: number; txSlot: number; timestampMs: number | null }>;

export type HolderLink = Readonly<{
  kind: LinkKind;
  from: string;
  to: string;
  count: number;
  /** The coin `to` received through these transactions; 0 for gas. */
  amount: bigint;
  first: LinkProof;
  last: LinkProof;
}>;

export type HolderCluster = Readonly<{
  id: number;
  members: readonly string[];
  balance: bigint;
  shareBps: bigint;
  /** How strongly its wallets are linked: "strong" today; "medium" and "weak" as the engine adds them. */
  grade: string;
  boughtMeme: bigint;
  boughtQuote: bigint;
  soldMeme: bigint;
  /** `soldMeme` as a share of `boughtMeme`; above 10000 when members sold coin received by transfer. */
  soldBps: bigint | null;
}>;

export type CoinLinks = Readonly<{
  coin: string;
  liveSupply: bigint;
  linkedShareBps: bigint;
  holders: readonly LinkedHolder[];
  clusters: readonly HolderCluster[];
  links: readonly HolderLink[];
  checkpoint: number;
  timestampMs: number;
}>;

const ZERO_ADDRESS = `0x${"0".repeat(64)}`;
const HOLDER_CEILING = 200;
const DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const addressSchema = z.string().regex(SUI_OBJECT_ID_PATTERN);
const BODY_KEYS = ["coin", "live_supply", "linked_share_bps", "linked_clusters", "holders", "clusters", "links", "coverage", "checkpoint", "timestamp_ms"];

function address(value: unknown, field: string): string {
  if (!matchesSchema(addressSchema, value) || value === ZERO_ADDRESS) throw new ContractViolation(field, "must be an address other than 0x0");
  return value;
}

function list(value: unknown, field: string, max?: number): unknown[] {
  const schema = max === undefined ? listSchema : listSchema.max(max);
  return contractValue(schema, value, field, max === undefined ? "must be a list" : `must be a list of at most ${max}`);
}

function proof(value: unknown, field: string): LinkProof {
  const body = contractObject(value, field, ["digest", "checkpoint", "tx_slot"], ["timestamp_ms"]);
  if (body.digest !== null && !matchesSchema(z.string().regex(DIGEST), body.digest)) {
    throw new ContractViolation(`${field}.digest`, "must be a transaction digest or null");
  }
  return {
    digest: body.digest as string | null,
    checkpoint: parseCount(body.checkpoint, `${field}.checkpoint`),
    txSlot: parseCount(body.tx_slot, `${field}.tx_slot`),
    timestampMs: body.timestamp_ms === undefined ? null : parseCount(body.timestamp_ms, `${field}.timestamp_ms`),
  };
}

function share(amount: bigint, supply: bigint): bigint {
  return supply === 0n ? 0n : (amount * 10_000n) / supply;
}

/** A validated links answer for `coinType`: members, links and cluster indexes all name mapped holders. */
export function parseCoinLinks(coinType: string, body: unknown): CoinLinks {
  const answer = contractObject(body, "body", BODY_KEYS, ["provenance"]);
  if (answer.coin !== coinType) throw new ContractViolation("coin", "must be the requested coin");
  const liveSupply = parseAtomic(answer.live_supply, "live_supply", 64);

  const rawClusters = list(answer.clusters, "clusters", HOLDER_CEILING);
  const holders = list(answer.holders, "holders", HOLDER_CEILING).map((value, index): LinkedHolder => {
    const field = `holders[${index}]`;
    const row = contractObject(value, field, ["address", "balance", "share_bps", "cluster", "bundled"]);
    const balance = parseAtomic(row.balance, `${field}.balance`, 64);
    const shareBps = parseAtomic(row.share_bps, `${field}.share_bps`);
    if (shareBps !== share(balance, liveSupply)) throw new ContractViolation(`${field}.share_bps`, "is floor(balance × 10000 ÷ live_supply)");
    const cluster = row.cluster === null ? null : parseCount(row.cluster, `${field}.cluster`);
    if (cluster !== null && cluster >= rawClusters.length) throw new ContractViolation(`${field}.cluster`, "must name a cluster");
    if (typeof row.bundled !== "boolean") throw new ContractViolation(`${field}.bundled`, "must be a boolean");
    return { address: address(row.address, `${field}.address`), balance, shareBps, cluster, bundled: row.bundled };
  });
  const mapped = new Map(holders.map((holder) => [holder.address, holder]));
  if (mapped.size !== holders.length) throw new ContractViolation("holders", "must not repeat an address");

  const clusters = rawClusters.map((value, index): HolderCluster => {
    const field = `clusters[${index}]`;
    const row = contractObject(value, field, ["id", "members", "balance", "share_bps", "grade", "bought_meme", "bought_quote", "sold_meme", "sold_bps"]);
    if (row.id !== index) throw new ContractViolation(`${field}.id`, "is the cluster's index");
    // Later grades (medium, weak) are read the same way; the view does not show the grade yet.
    if (typeof row.grade !== "string" || !/^[a-z_]{1,16}$/.test(row.grade)) throw new ContractViolation(`${field}.grade`, "must be a grade name");
    const members = list(row.members, `${field}.members`).map((member, at) => address(member, `${field}.members[${at}]`));
    if (members.length < 2 || new Set(members).size !== members.length) throw new ContractViolation(`${field}.members`, "has at least two distinct holders");
    let held = 0n;
    for (const member of members) {
      const holder = mapped.get(member);
      if (holder?.cluster !== index) throw new ContractViolation(`${field}.members`, "must be mapped holders of this cluster");
      held += holder.balance;
    }
    const balance = parseAtomic(row.balance, `${field}.balance`);
    if (balance !== held) throw new ContractViolation(`${field}.balance`, "is its members' balances");
    const shareBps = parseAtomic(row.share_bps, `${field}.share_bps`);
    if (shareBps !== share(balance, liveSupply)) throw new ContractViolation(`${field}.share_bps`, "is floor(balance × 10000 ÷ live_supply)");
    return {
      id: index,
      members,
      balance,
      shareBps,
      grade: row.grade,
      boughtMeme: parseAtomic(row.bought_meme, `${field}.bought_meme`),
      boughtQuote: parseAtomic(row.bought_quote, `${field}.bought_quote`),
      soldMeme: parseAtomic(row.sold_meme, `${field}.sold_meme`),
      soldBps: row.sold_bps === null ? null : parseAtomic(row.sold_bps, `${field}.sold_bps`),
    };
  });
  const clustered = holders.filter((holder) => holder.cluster !== null).length;
  if (clustered !== clusters.reduce((sum, cluster) => sum + cluster.members.length, 0)) {
    throw new ContractViolation("holders", "each clustered holder is a member of its cluster");
  }

  const seen = new Set<string>();
  const links = list(answer.links, "links").flatMap((value, index): HolderLink[] => {
    const field = `links[${index}]`;
    const row = contractObject(value, field, ["kind", "from", "to", "count", "amount", "first", "last"]);
    // A kind added upstream later is evidence this client cannot word yet: leave it out, keep the rest.
    if (typeof row.kind !== "string" || !/^[a-z_]{1,16}$/.test(row.kind)) throw new ContractViolation(`${field}.kind`, "must be a kind name");
    if (!matchesSchema(z.enum(LINK_KINDS), row.kind)) return [];
    const kind = row.kind;
    const from = address(row.from, `${field}.from`);
    const to = address(row.to, `${field}.to`);
    const ends = [mapped.get(from), mapped.get(to)];
    if (from === to || ends.some((end) => end?.cluster === null || end === undefined) || ends[0]?.cluster !== ends[1]?.cluster) {
      throw new ContractViolation(field, "joins two mapped holders of one cluster");
    }
    const key = `${kind}:${from}:${to}`;
    if (seen.has(key)) throw new ContractViolation(field, "must not repeat a kind between the same holders");
    seen.add(key);
    return [{
      kind, from, to,
      count: parseCount(row.count, `${field}.count`),
      amount: parseAtomic(row.amount, `${field}.amount`),
      first: proof(row.first, `${field}.first`),
      last: proof(row.last, `${field}.last`),
    }];
  });

  const linkedShareBps = parseAtomic(answer.linked_share_bps, "linked_share_bps");
  const linked = clusters.reduce((sum, cluster) => sum + cluster.balance, 0n);
  if (linkedShareBps !== share(linked, liveSupply)) throw new ContractViolation("linked_share_bps", "is floor(clustered balance × 10000 ÷ live_supply)");
  const coverage = contractObject(answer.coverage, "coverage", ["holders", "changes_per_holder", "dust_floor"]);
  if (parseCount(coverage.holders, "coverage.holders") !== holders.length) throw new ContractViolation("coverage.holders", "is the number of holders mapped");
  parseCount(coverage.changes_per_holder, "coverage.changes_per_holder");
  parseAtomic(coverage.dust_floor, "coverage.dust_floor", 64);
  if (parseCount(answer.linked_clusters, "linked_clusters") !== clusters.length) throw new ContractViolation("linked_clusters", "is the number of clusters");
  return {
    coin: coinType,
    liveSupply,
    linkedShareBps,
    holders,
    clusters,
    links,
    checkpoint: parseCount(answer.checkpoint, "checkpoint"),
    timestampMs: parseCount(answer.timestamp_ms, "timestamp_ms"),
  };
}

export function coinLinksPath(coinType: string): string {
  if (!COIN_TYPE.test(coinType)) throw new Error("coin_type must be a canonical coin type");
  return `/v1/coins/${coinType}/links`;
}

/** Reads a coin's possibly linked holders from blast-infra, validated, with its provenance. */
export function readCoinLinks(coinType: string, dependencies: MarketDataDependencies): Promise<RoutedRead<V1Answer<CoinLinks>>> {
  return readV1("market", coinLinksPath(coinType), (body) => parseCoinLinks(coinType, body), dependencies);
}
