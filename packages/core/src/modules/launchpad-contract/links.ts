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
 * Strong evidence, the only kind that joins clusters (`links`):
 * - `transfer`: `from`'s balance fell and `to`'s rose in one transaction (this coin).
 * - `sent_for`: `from` sent a transaction that raised `to`'s balance of this coin while its own
 *   balance stayed put, and `to`'s rise was the largest in it (a swap's fee leg never counts).
 * - `gas`: `from` paid the gas of `to`'s transaction.
 * - `asset_transfer`: SUI or a stable moved between the two, in either direction (history the
 *   engine crawled).
 * - `sponsored`: `from` paid `to`'s gas in history the engine crawled; `amount` is the SUI paid.
 * - `funded`: `from` was the first wallet to send `to` SUI.
 *
 * A link's `coin_type` is the coin that moved; `coins` names each one's symbol and decimals once the
 * engine has them (null until then). Medium evidence (two holders sharing an outside wallet, a funder,
 * or a one-way or unvalued transfer) is `medium_groups`, which never joins clusters. A holder the engine
 * lists as a service (an exchange, router, Blast's own wallets) has no cluster and is in no group.
 * Every key slice 2 added is optional here, so this reader accepts the engine before and after it.
 * blast-infra only ever adds keys, so one this reader does not know is ignored, at any level; the known
 * ones are still required and checked.
 *
 * Shares are of live supply, floored, in basis points. A proof names its checkpoint and position;
 * its digest is null for a plain transfer no Blast package took part in, and its position is null
 * for history the engine crawled (never both).
 */

export const LINK_KINDS = ["transfer", "sent_for", "gas", "asset_transfer", "sponsored", "funded"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const SERVICE_KINDS = ["exchange", "router", "bridge", "gas_station", "payout", "blast", "service"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
/** A wallet the engine knows as a service: it gives and takes no links. */
export type WalletService = Readonly<{ kind: ServiceKind; name: string }>;

export type LinkedHolder = Readonly<{
  address: string;
  balance: bigint;
  shareBps: bigint;
  /** Index into `clusters`; null when linked to no other mapped holder. */
  cluster: number | null;
  /** It got the coin from one of its snipers within an hour of launch (blast-infra's `holder_health`). Not about linked groups. */
  bundled: boolean;
  /** The first wallet that sent it SUI, once the engine has crawled its history; null when unknown. */
  funder: HolderFunder | null;
  /** Set when the engine lists the wallet as a service (never in a cluster or group). */
  service: WalletService | null;
}>;

export type HolderFunder = Readonly<{
  address: string;
  /** The funder is itself one of the mapped holders. */
  isHolder: boolean;
  /** Set when the engine lists the funder as a service (an exchange withdrawal, a bridge). */
  service: WalletService | null;
  coinType: string;
  amount: bigint;
  digest: string;
  checkpoint: number;
  timestampMs: number;
}>;

/** Where evidence was seen. `txSlot` is null for crawled history; `timestampMs` is null only from an engine before slice 2. */
export type LinkProof = Readonly<{ digest: string | null; checkpoint: number; txSlot: number | null; timestampMs: number | null }>;

export type HolderLink = Readonly<{
  kind: LinkKind;
  from: string;
  to: string;
  count: number;
  /** The coin that moved (`coins` has its symbol and decimals); this coin for older answers. */
  coinType: string;
  /** What `to` received through these transactions, in `coinType` atoms; the SUI paid for `sponsored`; 0 for gas. */
  amount: bigint;
  first: LinkProof;
  last: LinkProof;
}>;

export type HolderCluster = Readonly<{
  id: number;
  members: readonly string[];
  balance: bigint;
  shareBps: bigint;
  /** How strongly its wallets are linked: "strong" today. */
  grade: string;
  boughtMeme: bigint;
  boughtQuote: bigint;
  soldMeme: bigint;
  /** `soldMeme` as a share of `boughtMeme`; above 10000 when members sold coin received by transfer. */
  soldBps: bigint | null;
}>;

export const MEDIUM_RELATIONS = ["one_way_transfer", "unvalued_transfer", "busy_holder", "sent_to", "received_from", "pass_through", "same_funder"] as const;
export type MediumRelation = (typeof MEDIUM_RELATIONS)[number];

/** One transfer behind a Medium group. */
export type LinkLeg = Readonly<{
  from: string;
  to: string;
  coinType: string;
  amount: bigint;
  digest: string | null;
  checkpoint: number;
  txSlot: number | null;
  timestampMs: number;
}>;

/** Holders tied by Medium evidence around `via` (an outside wallet; null for an unvalued transfer between them). */
export type MediumGroup = Readonly<{
  id: number;
  relation: MediumRelation;
  via: string | null;
  coinType: string | null;
  members: readonly string[];
  balance: bigint;
  shareBps: bigint;
  proofs: readonly LinkLeg[];
}>;

/** This coin reaching a holder from a wallet outside the map (a buy from a pool is not one). */
export type LinkInflow = Readonly<{
  from: string;
  fromService: WalletService | null;
  to: string;
  count: number;
  amount: bigint;
  first: LinkProof;
  last: LinkProof;
}>;

export type LinkCoin = Readonly<{ symbol: string | null; decimals: number | null }>;

/** How far the engine has crawled the mapped holders' history; `watched` 0 means this coin's holders are not crawled. */
export type LinkHistory = Readonly<{ watched: number; complete: number; partial: number; pending: number; asOfMs: number | null }>;

export type CoinLinks = Readonly<{
  coin: string;
  liveSupply: bigint;
  linkedShareBps: bigint;
  /** Strong cluster members with Medium group members; null from an engine before slice 2. */
  possibleShareBps: bigint | null;
  possibleWallets: number | null;
  /** The share held by holders listed as services; null when the engine does not send it. */
  serviceShareBps: bigint | null;
  mediumGroups: readonly MediumGroup[];
  inflows: readonly LinkInflow[];
  inflowsTruncated: boolean;
  /** Rows this answer does not list: what the engine left out to bound it, plus any this reader cannot word. */
  linksOmitted: number;
  mediumGroupsOmitted: number;
  /** Symbol and decimals of every coin a link, funder or inflow names. */
  coins: ReadonlyMap<string, LinkCoin>;
  history: LinkHistory | null;
  /** Snapshot holders have wallet receipts only. None means no evidence, null a legacy read. */
  balanceHistory: "full" | "none" | "snapshot" | null;
  /** The earliest moment this coin's map can be read as of (`day` in `readCoinLinks`); null when it has no past maps. */
  pastFromMs: number | null;
  holders: readonly LinkedHolder[];
  clusters: readonly HolderCluster[];
  links: readonly HolderLink[];
  checkpoint: number;
  timestampMs: number;
}>;

const ZERO_ADDRESS = `0x${"0".repeat(64)}`;
const HOLDER_CEILING = 200;
const DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** An enum word; a later one (`transfer_v2`) is read around by the caller, never refused. */
const NAME = /^[a-z0-9_]{1,64}$/;
const addressSchema = z.string().regex(SUI_OBJECT_ID_PATTERN);
const BODY_KEYS = ["coin", "live_supply", "linked_share_bps", "linked_clusters", "holders", "clusters", "links", "coverage", "checkpoint", "timestamp_ms"];
const LATER_BODY_KEYS = ["provenance", "possible_share_bps", "possible_wallets", "medium_groups", "inflows", "inflows_truncated", "coins", "service_share_bps", "links_omitted", "medium_groups_omitted"];
const INFLOW_CEILING = 100;
const PROOF_CEILING = 10;
/** Shown at most; an engine from before its own cap can send more, so the rest count as omitted rather than failing the answer. */
const MEDIUM_CEILING = 2_000;

const recordSchema = z.record(z.string(), z.unknown());

/** `contractObject` over the keys this reader knows: a key the engine added later never fails the answer. */
function openObject(value: unknown, field: string, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!matchesSchema(recordSchema, value)) return contractObject(value, field, keys, optional);
  const known = [...keys, ...optional].filter((key) => Object.hasOwn(value, key));
  return contractObject(Object.fromEntries(known.map((key) => [key, value[key]])), field, keys, optional);
}

/** A slice 2 key an older engine leaves out. */
const absent = (value: unknown): value is null | undefined => value === null || value === undefined;

const optionalCount = (value: unknown, field: string): number | null => absent(value) ? null : parseCount(value, field);
const omitted = (value: unknown, field: string): number => optionalCount(value, field) ?? 0;
const rowsOf = (value: unknown): number => Array.isArray(value) ? value.length : 0;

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

function name(value: unknown, field: string): string {
  if (typeof value !== "string" || !NAME.test(value)) throw new ContractViolation(field, "must be a name");
  return value;
}

function digest(value: unknown, field: string): string | null {
  if (value !== null && !matchesSchema(z.string().regex(DIGEST), value)) throw new ContractViolation(field, "must be a transaction digest or null");
  return value as string | null;
}

function flag(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new ContractViolation(field, "must be a boolean");
  return value;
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

function mappedHolder(value: unknown, field: string, mapped: ReadonlyMap<string, LinkedHolder>): string {
  const holder = address(value, field);
  if (!mapped.has(holder)) throw new ContractViolation(field, "must be a mapped holder");
  return holder;
}

/** Digest and position: never both null (a committed plain transfer has no digest, crawled history no position). */
function located(body: Record<string, unknown>, field: string): Pick<LinkProof, "digest" | "txSlot"> {
  const at = { digest: digest(body.digest, `${field}.digest`), txSlot: optionalCount(body.tx_slot, `${field}.tx_slot`) };
  if (at.digest === null && at.txSlot === null) throw new ContractViolation(field, "names a digest or a position");
  return at;
}

function proof(value: unknown, field: string): LinkProof {
  const body = openObject(value, field, ["digest", "checkpoint", "tx_slot"], ["timestamp_ms"]);
  return {
    ...located(body, field),
    checkpoint: parseCount(body.checkpoint, `${field}.checkpoint`),
    timestampMs: optionalCount(body.timestamp_ms, `${field}.timestamp_ms`),
  };
}

function leg(value: unknown, field: string): LinkLeg {
  const body = openObject(value, field, ["from", "to", "coin_type", "amount", "digest", "checkpoint", "tx_slot", "timestamp_ms"]);
  return {
    from: outsideAddress(body.from, `${field}.from`),
    to: outsideAddress(body.to, `${field}.to`),
    coinType: coinTypeOf(body.coin_type, `${field}.coin_type`),
    amount: parseAtomic(body.amount, `${field}.amount`),
    ...located(body, field),
    checkpoint: parseCount(body.checkpoint, `${field}.checkpoint`),
    timestampMs: parseCount(body.timestamp_ms, `${field}.timestamp_ms`),
  };
}

/** A service label; a kind this reader does not know yet reads as a plain service, never a failed answer. */
export function parseWalletService(value: unknown, field: string): WalletService | null {
  if (absent(value)) return null;
  const body = openObject(value, field, ["kind", "name"]);
  const kind = name(body.kind, `${field}.kind`);
  if (typeof body.name !== "string" || body.name.trim() === "") throw new ContractViolation(`${field}.name`, "must be a name");
  // The engine's table sets no length; a long name is shortened, never a failed map.
  return { kind: matchesSchema(z.enum(SERVICE_KINDS), kind) ? kind : "service", name: body.name.trim().slice(0, 64) };
}

function funder(value: unknown, field: string): HolderFunder | null {
  if (absent(value)) return null;
  // `service` arrives with PR B's regenerated answer; optional so the engine can ship it after this reader.
  const body = openObject(value, field, ["address", "holder", "coin_type", "amount", "digest", "checkpoint", "timestamp_ms"], ["service"]);
  const at = digest(body.digest, `${field}.digest`);
  if (at === null) throw new ContractViolation(`${field}.digest`, "must be a transaction digest");
  return {
    address: outsideAddress(body.address, `${field}.address`),
    isHolder: flag(body.holder, `${field}.holder`),
    service: parseWalletService(body.service, `${field}.service`),
    coinType: coinTypeOf(body.coin_type, `${field}.coin_type`),
    amount: parseAtomic(body.amount, `${field}.amount`, 64),
    digest: at,
    checkpoint: parseCount(body.checkpoint, `${field}.checkpoint`),
    timestampMs: parseCount(body.timestamp_ms, `${field}.timestamp_ms`),
  };
}

function coins(value: unknown): ReadonlyMap<string, LinkCoin> {
  if (absent(value)) return new Map();
  contractValue(z.record(z.string(), z.unknown()), value, "coins", "must be an object of coin types");
  return new Map(Object.entries(value as Record<string, unknown>).map(([type, meta]) => {
    const field = `coins[${type}]`;
    coinTypeOf(type, field);
    const body = openObject(meta, field, ["symbol", "decimals"]);
    const decimals = optionalCount(body.decimals, `${field}.decimals`);
    // Beyond what any amount here can use: read as unknown, so the row falls back to its ticker.
    return [type, { symbol: text(body.symbol, `${field}.symbol`, 32), decimals: decimals !== null && decimals <= 30 ? decimals : null }] as const;
  }));
}

/** Medium groups: a relation this reader does not know drops that group, never the answer. */
function mediumGroups(value: unknown, mapped: ReadonlyMap<string, LinkedHolder>, liveSupply: bigint): MediumGroup[] {
  if (absent(value)) return [];
  return list(value, "medium_groups").slice(0, MEDIUM_CEILING).flatMap((raw, index): MediumGroup[] => {
    const field = `medium_groups[${index}]`;
    const row = openObject(raw, field, ["id", "relation", "via", "coin_type", "members", "balance", "share_bps", "proofs"]);
    const relation = name(row.relation, `${field}.relation`);
    if (!matchesSchema(z.enum(MEDIUM_RELATIONS), relation)) return [];
    const members = list(row.members, `${field}.members`, HOLDER_CEILING).map((member, at) => mappedHolder(member, `${field}.members[${at}]`, mapped));
    if (members.length < 2 || new Set(members).size !== members.length) throw new ContractViolation(`${field}.members`, "has at least two distinct holders");
    if (members.some((member) => mapped.get(member)!.service !== null)) throw new ContractViolation(`${field}.members`, "never holds a service");
    const balance = parseAtomic(row.balance, `${field}.balance`);
    const shareBps = parseAtomic(row.share_bps, `${field}.share_bps`);
    if (shareBps !== share(balance, liveSupply)) throw new ContractViolation(`${field}.share_bps`, "is floor(balance × 10000 ÷ live_supply)");
    const proofs = list(row.proofs, `${field}.proofs`, PROOF_CEILING).map((item, at) => leg(item, `${field}.proofs[${at}]`));
    if (proofs.length === 0) throw new ContractViolation(`${field}.proofs`, "names at least one transfer");
    return [{
      id: parseCount(row.id, `${field}.id`),
      relation,
      via: absent(row.via) ? null : outsideAddress(row.via, `${field}.via`),
      coinType: absent(row.coin_type) ? null : coinTypeOf(row.coin_type, `${field}.coin_type`),
      members, balance, shareBps, proofs,
    }];
  });
}

function inflows(value: unknown, mapped: ReadonlyMap<string, LinkedHolder>): LinkInflow[] {
  if (absent(value)) return [];
  return list(value, "inflows", INFLOW_CEILING).map((raw, index): LinkInflow => {
    const field = `inflows[${index}]`;
    const row = openObject(raw, field, ["from", "from_service", "to", "count", "amount", "first", "last"]);
    return {
      from: outsideAddress(row.from, `${field}.from`),
      fromService: parseWalletService(row.from_service, `${field}.from_service`),
      to: mappedHolder(row.to, `${field}.to`, mapped),
      count: parseCount(row.count, `${field}.count`),
      // A sum over `count` transfers: it can pass u64.
      amount: parseAtomic(row.amount, `${field}.amount`),
      first: proof(row.first, `${field}.first`),
      last: proof(row.last, `${field}.last`),
    };
  });
}

function history(value: unknown): LinkHistory | null {
  if (absent(value)) return null;
  const body = openObject(value, "coverage.history", ["watched", "complete", "partial", "pending", "as_of"]);
  return {
    watched: parseCount(body.watched, "coverage.history.watched"),
    complete: parseCount(body.complete, "coverage.history.complete"),
    partial: parseCount(body.partial, "coverage.history.partial"),
    pending: parseCount(body.pending, "coverage.history.pending"),
    asOfMs: optionalCount(body.as_of, "coverage.history.as_of"),
  };
}

function balanceHistory(value: unknown): "full" | "none" | null {
  if (absent(value)) return null;
  if (value !== "full" && value !== "none") throw new ContractViolation("coverage.balance_history", "must be full or none");
  return value;
}

function share(amount: bigint, supply: bigint): bigint {
  return supply === 0n ? 0n : (amount * 10_000n) / supply;
}

/** A validated links answer for `coinType`: members, links and cluster indexes all name mapped holders. */
export function parseCoinLinks(coinType: string, body: unknown): CoinLinks {
  const answer = openObject(body, "body", BODY_KEYS, LATER_BODY_KEYS);
  if (answer.coin !== coinType) throw new ContractViolation("coin", "must be the requested coin");
  const liveSupply = parseAtomic(answer.live_supply, "live_supply", 64);

  const rawClusters = list(answer.clusters, "clusters", HOLDER_CEILING);
  const holders = list(answer.holders, "holders", HOLDER_CEILING).map((value, index): LinkedHolder => {
    const field = `holders[${index}]`;
    const row = openObject(value, field, ["address", "balance", "share_bps", "cluster", "bundled"], ["funder", "service"]);
    const balance = parseAtomic(row.balance, `${field}.balance`, 64);
    const shareBps = parseAtomic(row.share_bps, `${field}.share_bps`);
    if (shareBps !== share(balance, liveSupply)) throw new ContractViolation(`${field}.share_bps`, "is floor(balance × 10000 ÷ live_supply)");
    const cluster = row.cluster === null ? null : parseCount(row.cluster, `${field}.cluster`);
    if (cluster !== null && cluster >= rawClusters.length) throw new ContractViolation(`${field}.cluster`, "must name a cluster");
    const label = parseWalletService(row.service, `${field}.service`);
    if (label !== null && cluster !== null) throw new ContractViolation(`${field}.cluster`, "is null for a service");
    return {
      address: address(row.address, `${field}.address`), balance, shareBps, cluster, bundled: flag(row.bundled, `${field}.bundled`),
      funder: funder(row.funder, `${field}.funder`), service: label,
    };
  });
  const mapped = new Map(holders.map((holder) => [holder.address, holder]));
  if (mapped.size !== holders.length) throw new ContractViolation("holders", "must not repeat an address");

  const clusters = rawClusters.map((value, index): HolderCluster => {
    const field = `clusters[${index}]`;
    const row = openObject(value, field, ["id", "members", "balance", "share_bps", "grade", "bought_meme", "bought_quote", "sold_meme", "sold_bps"]);
    if (row.id !== index) throw new ContractViolation(`${field}.id`, "is the cluster's index");
    // A later grade is read the same way; the view does not show the grade yet.
    const grade = name(row.grade, `${field}.grade`);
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
      grade,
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
    const row = openObject(value, field, ["kind", "from", "to", "count", "amount", "first", "last"], ["coin_type"]);
    // A kind added upstream later is evidence this client cannot word yet: leave it out, keep the rest.
    const kind = name(row.kind, `${field}.kind`);
    if (!matchesSchema(z.enum(LINK_KINDS), kind)) return [];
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
      // A sum over `count` transactions: it can pass u64.
      amount: parseAtomic(row.amount, `${field}.amount`),
      first: proof(row.first, `${field}.first`),
      last: proof(row.last, `${field}.last`),
    }];
  });

  const groups = mediumGroups(answer.medium_groups, mapped, liveSupply);
  const linkedShareBps = parseAtomic(answer.linked_share_bps, "linked_share_bps");
  const linked = clusters.reduce((sum, cluster) => sum + cluster.balance, 0n);
  if (linkedShareBps !== share(linked, liveSupply)) throw new ContractViolation("linked_share_bps", "is floor(clustered balance × 10000 ÷ live_supply)");
  const coverage = openObject(answer.coverage, "coverage", ["holders", "changes_per_holder", "dust_floor"], ["edges_per_holder", "balance_history", "past_from_ms", "history", "wallet_evidence"]);
  const source = balanceHistory(coverage.balance_history);
  const snapshot = !absent(coverage.wallet_evidence) && flag(coverage.wallet_evidence, "coverage.wallet_evidence");
  if (snapshot && (source !== "none" || coverage.changes_per_holder !== 0 || absent(coverage.history))) {
    throw new ContractViolation("coverage.wallet_evidence", "requires wallet coverage without coin history");
  }
  if (!absent(coverage.edges_per_holder)) parseCount(coverage.edges_per_holder, "coverage.edges_per_holder");
  if (parseCount(coverage.holders, "coverage.holders") !== holders.length) throw new ContractViolation("coverage.holders", "is the number of holders mapped");
  parseCount(coverage.changes_per_holder, "coverage.changes_per_holder");
  parseAtomic(coverage.dust_floor, "coverage.dust_floor", 64);
  if (parseCount(answer.linked_clusters, "linked_clusters") !== clusters.length) throw new ContractViolation("linked_clusters", "is the number of clusters");
  return {
    coin: coinType,
    liveSupply,
    linkedShareBps,
    possibleShareBps: absent(answer.possible_share_bps) ? null : parseAtomic(answer.possible_share_bps, "possible_share_bps"),
    possibleWallets: optionalCount(answer.possible_wallets, "possible_wallets"),
    serviceShareBps: absent(answer.service_share_bps) ? null : parseAtomic(answer.service_share_bps, "service_share_bps"),
    mediumGroups: groups,
    inflows: inflows(answer.inflows, mapped),
    inflowsTruncated: absent(answer.inflows_truncated) ? false : flag(answer.inflows_truncated, "inflows_truncated"),
    linksOmitted: omitted(answer.links_omitted, "links_omitted") + rowsOf(answer.links) - links.length,
    mediumGroupsOmitted: omitted(answer.medium_groups_omitted, "medium_groups_omitted") + rowsOf(answer.medium_groups) - groups.length,
    coins: coins(answer.coins),
    history: history(coverage.history),
    balanceHistory: snapshot ? "snapshot" : source,
    pastFromMs: optionalCount(coverage.past_from_ms, "coverage.past_from_ms"),
    holders,
    clusters,
    links,
    checkpoint: parseCount(answer.checkpoint, "checkpoint"),
    timestampMs: parseCount(answer.timestamp_ms, "timestamp_ms"),
  };
}

/** `day`: a past UTC day (`YYYY-MM-DD`), a parameter of this app's own relay (`/api/launchpad/market`). */
export function coinLinksPath(coinType: string, day?: string): string {
  if (!COIN_TYPE.test(coinType)) throw new Error("coin_type must be a canonical coin type");
  if (day !== undefined && !z.iso.date().safeParse(day).success) throw new Error("day must be a date");
  return `/v1/coins/${coinType}/links${day === undefined ? "" : `?day=${day}`}`;
}

/** Reads a coin's possibly linked holders from blast-infra, validated, with its provenance: now, or when `day` ended. */
export function readCoinLinks(coinType: string, dependencies: MarketDataDependencies, day?: string): Promise<RoutedRead<V1Answer<CoinLinks>>> {
  return readV1("market", coinLinksPath(coinType, day), (body) => parseCoinLinks(coinType, body), dependencies);
}
