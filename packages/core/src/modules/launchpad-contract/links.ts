import { z } from "zod";
import { COIN_TYPE, COIN_TYPE_WITH_GENERICS, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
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
 * - `funded`: `from` was the first wallet to send `to` coins (its first funder).
 *
 * A link's `coin_type` is the coin that moved: this coin, SUI, a stable or another Blast coin;
 * `coins` names each one's symbol and decimals once the engine has them (null until then).
 * `links` and `clusters` are Strong evidence only. Medium evidence (two holders sharing an outside
 * wallet, a funder, or an unvalued transfer) is `medium_groups`, which never joins clusters.
 * Every key slice 2 added is optional, so this reader accepts the engine before and after it.
 *
 * Shares are of live supply, floored, in basis points. A link's proof names
 * its checkpoint and position; its digest is null for a plain transfer no
 * Blast package took part in.
 */

export const LINK_KINDS = ["transfer", "sent_for", "gas", "funded"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export type LinkedHolder = Readonly<{
  address: string;
  balance: bigint;
  shareBps: bigint;
  /** Index into `clusters`; null when linked to no other mapped holder. */
  cluster: number | null;
  /** The bundle check flagged this wallet at launch. */
  bundled: boolean;
  /** The first wallet that sent it coins, once the engine has crawled its history; null when unknown. */
  funder: HolderFunder | null;
}>;

export type HolderFunder = Readonly<{
  address: string;
  /** The funder is itself one of the mapped holders. */
  isHolder: boolean;
  coinType: string;
  amount: bigint;
  digest: string | null;
  checkpoint: number;
  timestampMs: number | null;
}>;

/**
 * Where a link was seen. `txSlot` is null for history the engine crawled; `timestampMs` is the
 * checkpoint's time and `amount` that leg's atoms (in the link's coin), when the engine sends them.
 */
export type LinkProof = Readonly<{ digest: string | null; checkpoint: number; txSlot: number | null; timestampMs: number | null; amount: bigint | null }>;

export type HolderLink = Readonly<{
  kind: LinkKind;
  from: string;
  to: string;
  count: number;
  /** The coin that moved (`coins` has its symbol and decimals); this coin for older answers. */
  coinType: string;
  /** "strong" for every row today; read as a name, so a later grade is not a failed answer. */
  grade: string;
  /** What `to` received through these transactions, in `coinType` atoms; 0 for gas. */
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

export const MEDIUM_KINDS = ["shared_counterparty", "same_funder", "unvalued_transfer"] as const;
export type MediumKind = (typeof MEDIUM_KINDS)[number];
export const MEDIUM_DIRECTIONS = ["sent_to", "received_from", "funded_by", "sent", "received"] as const;
export type MediumDirection = (typeof MEDIUM_DIRECTIONS)[number];

/** One holder's leg in a Medium group: what it did with the outside wallet (`via`). */
export type MediumMember = Readonly<{
  address: string;
  direction: MediumDirection;
  amount: bigint;
  digest: string | null;
  checkpoint: number;
  timestampMs: number | null;
}>;

/** Holders who share an outside wallet, a funder or an unvalued transfer: a star around `via`. */
export type MediumGroup = Readonly<{
  id: number;
  kind: MediumKind;
  /** The outside wallet they share; null for an unvalued transfer between them. */
  via: string | null;
  viaLabel: string | null;
  coinType: string;
  shareBps: bigint;
  members: readonly MediumMember[];
}>;

/** Coin that reached a holder from a wallet outside the map (exchanges and services left out). */
export type LinkInflow = Readonly<{
  to: string;
  from: string;
  amount: bigint;
  shareBps: bigint;
  count: number;
  first: LinkProof;
  last: LinkProof;
}>;

export type LinkCoin = Readonly<{ symbol: string | null; decimals: number | null }>;

export type CoinLinks = Readonly<{
  coin: string;
  liveSupply: bigint;
  linkedShareBps: bigint;
  /** Strong cluster members with Medium group members; null from an engine before slice 2. */
  possibleShareBps: bigint | null;
  possibleWallets: number | null;
  mediumGroups: readonly MediumGroup[];
  inflows: readonly LinkInflow[];
  /** Symbol and decimals of every coin a link, funder or inflow names. */
  coins: ReadonlyMap<string, LinkCoin>;
  /** Holders whose wallet history the engine has crawled completely, partly, or not yet. */
  history: Readonly<{ complete: number; partial: number; pending: number }> | null;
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
const LATER_BODY_KEYS = ["provenance", "possible_share_bps", "possible_wallets", "medium_groups", "inflows", "coins"];
const INFLOW_CEILING = 50;
/** A bound, not a contract: 200 holders can share more outside wallets than they number. */
const MEDIUM_CEILING = 2_000;

/** A slice 2 key the engine may send as null or leave out: both read as absent. */
const absent = (value: unknown): value is null | undefined => value === null || value === undefined;

/** A canonical coin type, generics included (an LP coin can move between holders). */
function coinTypeOf(value: unknown, field: string): string {
  if (typeof value !== "string" || !COIN_TYPE_WITH_GENERICS.test(value)) throw new ContractViolation(field, "must be a canonical coin type");
  return value;
}

/** An outside wallet: any address, `0x0` included (two holders can both send there). */
function outsideAddress(value: unknown, field: string): string {
  if (!matchesSchema(addressSchema, value)) throw new ContractViolation(field, "must be an address");
  return value;
}

function gradeName(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[a-z_]{1,16}$/.test(value)) throw new ContractViolation(field, "must be a grade name");
  return value;
}

function digest(value: unknown, field: string): string | null {
  if (value !== null && !matchesSchema(z.string().regex(DIGEST), value)) throw new ContractViolation(field, "must be a transaction digest or null");
  return value as string | null;
}

function optionalTime(value: unknown, field: string): number | null {
  return absent(value) ? null : parseCount(value, field);
}

function text(value: unknown, field: string, max: number): string | null {
  if (absent(value)) return null;
  if (typeof value !== "string") throw new ContractViolation(field, "must be text or null");
  // Third-party coins name themselves: an over-long name is not shown, not a failed answer.
  return value.length > max ? null : value;
}

function address(value: unknown, field: string): string {
  if (!matchesSchema(addressSchema, value) || value === ZERO_ADDRESS) throw new ContractViolation(field, "must be an address other than 0x0");
  return value;
}

function list(value: unknown, field: string, max?: number): unknown[] {
  const schema = max === undefined ? listSchema : listSchema.max(max);
  return contractValue(schema, value, field, max === undefined ? "must be a list" : `must be a list of at most ${max}`);
}

function proof(value: unknown, field: string): LinkProof {
  const body = contractObject(value, field, ["digest", "checkpoint"], ["tx_slot", "timestamp_ms", "amount"]);
  return {
    digest: digest(body.digest, `${field}.digest`),
    checkpoint: parseCount(body.checkpoint, `${field}.checkpoint`),
    txSlot: absent(body.tx_slot) ? null : parseCount(body.tx_slot, `${field}.tx_slot`),
    timestampMs: optionalTime(body.timestamp_ms, `${field}.timestamp_ms`),
    amount: absent(body.amount) ? null : parseAtomic(body.amount, `${field}.amount`, 64),
  };
}

function funder(value: unknown, field: string): HolderFunder | null {
  if (absent(value)) return null;
  const body = contractObject(value, field, ["address", "is_holder", "coin_type", "amount", "digest", "checkpoint"], ["timestamp_ms"]);
  if (typeof body.is_holder !== "boolean") throw new ContractViolation(`${field}.is_holder`, "must be a boolean");
  return {
    address: outsideAddress(body.address, `${field}.address`),
    isHolder: body.is_holder,
    coinType: coinTypeOf(body.coin_type, `${field}.coin_type`),
    amount: parseAtomic(body.amount, `${field}.amount`, 64),
    digest: digest(body.digest, `${field}.digest`),
    checkpoint: parseCount(body.checkpoint, `${field}.checkpoint`),
    timestampMs: optionalTime(body.timestamp_ms, `${field}.timestamp_ms`),
  };
}

function coins(value: unknown): ReadonlyMap<string, LinkCoin> {
  if (absent(value)) return new Map();
  contractValue(z.record(z.string(), z.unknown()), value, "coins", "must be an object of coin types");
  return new Map(Object.entries(value as Record<string, unknown>).map(([type, meta]) => {
    const field = `coins[${type}]`;
    coinTypeOf(type, field);
    const body = contractObject(meta, field, ["symbol", "decimals"]);
    const decimals = absent(body.decimals) ? null : parseCount(body.decimals, `${field}.decimals`);
    // Beyond what any amount here can use: read as unknown, so the row falls back to its ticker.
    return [type, { symbol: text(body.symbol, `${field}.symbol`, 32), decimals: decimals !== null && decimals <= 30 ? decimals : null }] as const;
  }));
}

/** Medium groups: an unknown kind or direction drops that group or member (fewer than two members drops the group). */
function mediumGroups(value: unknown, mapped: ReadonlyMap<string, LinkedHolder>): MediumGroup[] {
  if (absent(value)) return [];
  return list(value, "medium_groups", MEDIUM_CEILING).flatMap((raw, index): MediumGroup[] => {
    const field = `medium_groups[${index}]`;
    const row = contractObject(raw, field, ["id", "kind", "coin_type", "share_bps", "members"], ["via", "via_label"]);
    if (typeof row.kind !== "string" || !/^[a-z_]{1,24}$/.test(row.kind)) throw new ContractViolation(`${field}.kind`, "must be a kind name");
    const members = list(row.members, `${field}.members`, HOLDER_CEILING).flatMap((member, at): MediumMember[] => {
      const where = `${field}.members[${at}]`;
      const leg = contractObject(member, where, ["address", "direction", "amount", "digest", "checkpoint"], ["timestamp_ms"]);
      if (typeof leg.direction !== "string" || !/^[a-z_]{1,24}$/.test(leg.direction)) throw new ContractViolation(`${where}.direction`, "must be a direction name");
      // A direction added later may name a wallet this reader does not expect: drop it before checking.
      if (!matchesSchema(z.enum(MEDIUM_DIRECTIONS), leg.direction)) return [];
      const holder = address(leg.address, `${where}.address`);
      if (!mapped.has(holder)) throw new ContractViolation(`${where}.address`, "must be a mapped holder");
      return [{
        address: holder,
        direction: leg.direction,
        amount: parseAtomic(leg.amount, `${where}.amount`, 64),
        digest: digest(leg.digest, `${where}.digest`),
        checkpoint: parseCount(leg.checkpoint, `${where}.checkpoint`),
        timestampMs: optionalTime(leg.timestamp_ms, `${where}.timestamp_ms`),
      }];
    });
    if (!matchesSchema(z.enum(MEDIUM_KINDS), row.kind) || new Set(members.map((member) => member.address)).size < 2) return [];
    return [{
      id: parseCount(row.id, `${field}.id`),
      kind: row.kind,
      via: absent(row.via) ? null : outsideAddress(row.via, `${field}.via`),
      viaLabel: text(row.via_label, `${field}.via_label`, 64),
      coinType: coinTypeOf(row.coin_type, `${field}.coin_type`),
      shareBps: parseAtomic(row.share_bps, `${field}.share_bps`),
      members,
    }];
  });
}

function inflows(value: unknown, mapped: ReadonlyMap<string, LinkedHolder>): LinkInflow[] {
  if (absent(value)) return [];
  return list(value, "inflows", INFLOW_CEILING).map((raw, index): LinkInflow => {
    const field = `inflows[${index}]`;
    const row = contractObject(raw, field, ["to", "from", "amount", "share_bps", "count", "first", "last"]);
    const to = address(row.to, `${field}.to`);
    if (!mapped.has(to)) throw new ContractViolation(`${field}.to`, "must be a mapped holder");
    return {
      to,
      from: outsideAddress(row.from, `${field}.from`),
      // A sum over `count` transfers: it can pass u64.
      amount: parseAtomic(row.amount, `${field}.amount`),
      shareBps: parseAtomic(row.share_bps, `${field}.share_bps`),
      count: parseCount(row.count, `${field}.count`),
      first: proof(row.first, `${field}.first`),
      last: proof(row.last, `${field}.last`),
    };
  });
}

function share(amount: bigint, supply: bigint): bigint {
  return supply === 0n ? 0n : (amount * 10_000n) / supply;
}

/** A validated links answer for `coinType`: members, links and cluster indexes all name mapped holders. */
export function parseCoinLinks(coinType: string, body: unknown): CoinLinks {
  const answer = contractObject(body, "body", BODY_KEYS, LATER_BODY_KEYS);
  if (answer.coin !== coinType) throw new ContractViolation("coin", "must be the requested coin");
  const liveSupply = parseAtomic(answer.live_supply, "live_supply", 64);

  const rawClusters = list(answer.clusters, "clusters", HOLDER_CEILING);
  const holders = list(answer.holders, "holders", HOLDER_CEILING).map((value, index): LinkedHolder => {
    const field = `holders[${index}]`;
    const row = contractObject(value, field, ["address", "balance", "share_bps", "cluster", "bundled"], ["funder"]);
    const balance = parseAtomic(row.balance, `${field}.balance`, 64);
    const shareBps = parseAtomic(row.share_bps, `${field}.share_bps`);
    if (shareBps !== share(balance, liveSupply)) throw new ContractViolation(`${field}.share_bps`, "is floor(balance × 10000 ÷ live_supply)");
    const cluster = row.cluster === null ? null : parseCount(row.cluster, `${field}.cluster`);
    if (cluster !== null && cluster >= rawClusters.length) throw new ContractViolation(`${field}.cluster`, "must name a cluster");
    if (typeof row.bundled !== "boolean") throw new ContractViolation(`${field}.bundled`, "must be a boolean");
    return { address: address(row.address, `${field}.address`), balance, shareBps, cluster, bundled: row.bundled, funder: funder(row.funder, `${field}.funder`) };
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
    const row = contractObject(value, field, ["kind", "from", "to", "count", "amount", "first", "last"], ["coin_type", "grade"]);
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
    // One row per kind and coin between two holders: A sending B this coin and SUI is two rows.
    const rowCoin = absent(row.coin_type) ? coinType : coinTypeOf(row.coin_type, `${field}.coin_type`);
    const key = `${kind}:${rowCoin}:${from}:${to}`;
    if (seen.has(key)) throw new ContractViolation(field, "must not repeat a kind and coin between the same holders");
    seen.add(key);
    return [{
      kind, from, to,
      count: parseCount(row.count, `${field}.count`),
      coinType: rowCoin,
      grade: absent(row.grade) ? "strong" : gradeName(row.grade, `${field}.grade`),
      // A sum over `count` transactions: it can pass u64.
      amount: parseAtomic(row.amount, `${field}.amount`),
      first: proof(row.first, `${field}.first`),
      last: proof(row.last, `${field}.last`),
    }];
  });

  const linkedShareBps = parseAtomic(answer.linked_share_bps, "linked_share_bps");
  const linked = clusters.reduce((sum, cluster) => sum + cluster.balance, 0n);
  if (linkedShareBps !== share(linked, liveSupply)) throw new ContractViolation("linked_share_bps", "is floor(clustered balance × 10000 ÷ live_supply)");
  const coverage = contractObject(answer.coverage, "coverage", ["holders", "changes_per_holder", "dust_floor"], ["history"]);
  const history = absent(coverage.history) ? null : contractObject(coverage.history, "coverage.history", ["complete", "partial", "pending"]);
  if (parseCount(coverage.holders, "coverage.holders") !== holders.length) throw new ContractViolation("coverage.holders", "is the number of holders mapped");
  parseCount(coverage.changes_per_holder, "coverage.changes_per_holder");
  parseAtomic(coverage.dust_floor, "coverage.dust_floor", 64);
  if (parseCount(answer.linked_clusters, "linked_clusters") !== clusters.length) throw new ContractViolation("linked_clusters", "is the number of clusters");
  return {
    coin: coinType,
    liveSupply,
    linkedShareBps,
    possibleShareBps: absent(answer.possible_share_bps) ? null : parseAtomic(answer.possible_share_bps, "possible_share_bps"),
    possibleWallets: absent(answer.possible_wallets) ? null : parseCount(answer.possible_wallets, "possible_wallets"),
    mediumGroups: mediumGroups(answer.medium_groups, mapped),
    inflows: inflows(answer.inflows, mapped),
    coins: coins(answer.coins),
    history: history && {
      complete: parseCount(history.complete, "coverage.history.complete"),
      partial: parseCount(history.partial, "coverage.history.partial"),
      pending: parseCount(history.pending, "coverage.history.pending"),
    },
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
