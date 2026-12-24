import type { SuiClientTypes } from "@mysten/sui/client";
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { SOCIAL_WALLET_MAP_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import { walletMapBalance, walletMapCursor, walletMapPage, type WalletMapPage } from "@blast/core/modules/social/contracts/wallet-map.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { createReadCache, sharedLoad, SHARED_READ_TTL_MS, type SharedPublicRead } from "../read-cache.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";

const checkpoint = z.string().regex(/^(0|[1-9]\d{0,14})$/).transform(Number);
const parameters = z.union([
  z.strictObject({ direction: z.literal("first") }),
  z.strictObject({ coin: z.string().regex(COIN_TYPE) }),
  z.strictObject({
    direction: z.enum(["sent", "received"]), start: checkpoint, before: checkpoint.optional(), cursor: walletMapCursor.optional(),
  }).refine(q => q.before === undefined || (q.direction === "received" && q.before > q.start && q.before <= q.start + 4_001_000)),
]);
type Query = z.infer<typeof parameters>;
type Node = Pick<SuiGrpcClient["core"], "getBalance" | "listTransactions">;
type Read = (address: string, query: Query) => Promise<{ balance: string } | WalletMapPage>;
type Transaction = Pick<SuiClientTypes.Transaction<{ balanceChanges: true; effects: true; transaction: true }>,
  "sender" | "balanceChanges" | "digest" | "checkpoint" | "timestampMs" | "effects" | "transaction">;
type Failed = Pick<Transaction, "sender" | "balanceChanges">;
const INCLUDE = { transaction: true, balanceChanges: true, effects: true } as const;

/** The framework calls a plain send is made of: splitting, joining and sending the signer's own coins and address
 * balances. The indexer's list (`SENDS` in blast-infra's `wallet_links/edges.rs`), so a payment is the same in both. */
const SENDS = new Set(Object.entries({
  balance: ["destroy_zero", "join", "redeem_funds", "send_funds", "split", "value", "zero"],
  coin: ["destroy_zero", "divide_into_n", "from_balance", "into_balance", "join", "redeem_funds", "send_funds", "split", "value", "zero"],
  funds_accumulator: ["withdrawal_join", "withdrawal_limit", "withdrawal_owner", "withdrawal_split"],
  object: ["id_from_address"],
  pay: ["divide_and_keep", "join", "join_vec", "join_vec_and_transfer", "keep", "split", "split_and_transfer", "split_vec"],
  sui: ["transfer"],
  transfer: ["public_transfer"],
  tx_context: ["epoch", "epoch_timestamp_ms", "sender"],
}).flatMap(([module, calls]) => calls.map(call => module + "::" + call)));
const ASSEMBLY = new Set(["SplitCoins", "MergeCoins", "TransferObjects", "MakeMoveVec"]);

/** Never interpret a swap or pool interaction as a direct payment. */
export function simpleSend(commands: readonly SuiClientTypes.TransactionCommand[]) {
  return commands.length > 0 && commands.every(command => {
    if (command.$kind !== "MoveCall") return ASSEMBLY.has(command.$kind);
    const call = command.MoveCall;
    return /^0x0*1$/.test(call.package) || (/^0x0*2$/.test(call.package) && SENDS.has(call.module + "::" + call.function));
  });
}

const amounts = (changes: Transaction["balanceChanges"]) => changes.map(({ coinType, address, amount }) => ({
  coinType: normalizeStructTag(coinType), address: normalizeSuiAddress(address), amount: BigInt(amount),
}));

/** What each address gained or lost, by coin, with the gas payer's fee put back: a sponsor's fee is not a payment. */
function netChanges({ balanceChanges, effects, transaction }: Transaction) {
  const { computationCost, storageCost, storageRebate } = effects.gasUsed;
  const net = new Map<string, Map<string, bigint>>();
  const add = (coin: string, owner: string, amount: bigint) => {
    const owners = net.get(coin) ?? new Map<string, bigint>();
    net.set(coin, owners.set(owner, (owners.get(owner) ?? 0n) + amount));
  };
  for (const { coinType, address, amount } of amounts(balanceChanges)) add(coinType, address, amount);
  if (transaction.gasData.owner) add(SUI_COIN_TYPE, normalizeSuiAddress(transaction.gasData.owner), BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate));
  return net;
}

/**
 * The payments of one transaction, by the indexer's rules: the signer alone lost the coin and gained nothing, and nobody
 * paid gave something back. It lists what one wallet did, so unlike the indexer it keeps small sends and long payouts.
 */
export function paymentRows(tx: Transaction): WalletMapPage["rows"] {
  const { sender, digest, timestampMs, checkpoint } = tx;
  if (!checkpoint || !timestampMs || !simpleSend(tx.transaction.commands)) return [];
  const net = netChanges(tx);
  const lost = new Set([...net.values()].flatMap(owners => [...owners].flatMap(([owner, amount]) => amount < 0n ? [owner] : [])));
  if ([...net.values()].some(owners => (owners.get(sender) ?? 0n) > 0n)) return [];
  return [...net].flatMap(([coinType, owners]) => {
    const losers = [...owners].filter(([, amount]) => amount < 0n);
    const gainers = [...owners].filter(([, amount]) => amount > 0n);
    if (losers.length !== 1 || losers[0]![0] !== sender || gainers.some(([owner]) => lost.has(owner))) return [];
    return gainers.map(([to, amount]) => ({ from: sender, to, coinType, amount: String(amount), digest, timestampMs, checkpoint: Number(checkpoint) }));
  });
}

type Archive = Pick<SuiGraphQLClient, "query"> & { core: Pick<Node, "listTransactions"> };
const coverage = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({
    chainIdentifier: z.literal("4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S"),
    serviceConfig: z.object({ availableRange: z.object({ first: z.object({ sequenceNumber: z.literal(0) }) }) }),
  }),
});

/** The indexer's `SUI_DUST`: less than 0.1 SUI is change or dust, and anyone can send dust to a new wallet. */
const FUNDING = 100_000_000n;
/** The indexer's `CROWD`: a send that paid more wallets than this at once is a payout and funds nobody. */
const CROWD = 4;
/** The indexer's `PAGE`: it looks for a first funder among a wallet's 50 oldest transactions, and judges none that has
 * more than 50 balance changes or commands. */
const PAGE = 50;
/** An index may scan part of its range and answer with a short page. Ask on, but not forever. */
const READS = 3;

/** The payment that gave a wallet its first SUI. */
function fundingRow(address: string, tx: Transaction) {
  if (tx.balanceChanges.length > PAGE || tx.transaction.commands.length > PAGE) return undefined;
  const paid = paymentRows(tx).filter(row => row.coinType === SUI_COIN_TYPE);
  return paid.length > CROWD ? undefined : paid.find(row => row.to === address && BigInt(row.amount) >= FUNDING);
}

/**
 * Who sent a wallet its first SUI, or undefined while these transactions leave it open. The full node prunes checkpoints,
 * so only a genesis-covered index can say, and only before the wallet acted or got SUI any other way. Coins it was sent
 * before that prove nothing and are skipped. The payment comes first: a sponsor whose gas ate what it was paid shows no gain.
 */
function firstFunding(address: string, transactions: readonly { Transaction?: Transaction; FailedTransaction?: Failed }[]) {
  for (const { Transaction: tx, FailedTransaction: failed } of transactions) {
    const paid = tx && fundingRow(address, tx);
    if (paid) return [paid];
    const { sender, balanceChanges } = tx ?? failed ?? { sender: "", balanceChanges: [] };
    const settled = sender === address || balanceChanges.length > PAGE || amounts(balanceChanges).some(change =>
      change.address === address && change.coinType === SUI_COIN_TYPE && change.amount > 0n);
    if (settled) return [];
  }
  return undefined;
}

/** `start` counts a call against the node budget as it is made, and refuses it when the budget is spent. */
function initialFunding(archive: Archive, start: () => void) {
  const ranges = createReadCache<boolean>(60_000, 1);
  return async (address: string, signal: AbortSignal) => {
    await ranges.read("affectedAddress", async () => {
      start();
      coverage.parse(await archive.query({ query: `query WalletCoverage {
        chainIdentifier
        serviceConfig { availableRange(type: "Query", field: "transactions", filters: ["affectedAddress"]) {
          first { sequenceNumber }
        } }
      }`, signal }));
      return true;
    });
    let after: string | undefined;
    let left = PAGE;
    for (let reads = 0; reads < READS; reads++) {
      start();
      const page = await archive.core.listTransactions({
        filter: { affectedAddress: address }, order: "ascending", limit: left, after, include: INCLUDE, signal,
      });
      const rows = firstFunding(address, page.transactions);
      left -= page.transactions.length;
      if (rows || left <= 0 || !page.hasNextPage) return walletMapPage.parse({ rows: rows ?? [], next: null });
      if (!page.endCursor || page.endCursor === after) break;
      after = page.endCursor;
    }
    throw new SocialRouteError("service_unavailable");
  };
}

type FirstQuery = Extract<Query, { direction: "first" }>;

function wantsFirst(query: Query): query is FirstQuery {
  return "direction" in query && query.direction === "first";
}

async function load(node: Node, address: string, q: Exclude<Query, FirstQuery>, signal: AbortSignal) {
  if ("coin" in q) {
    const { balance } = await node.getBalance({ owner: address, coinType: q.coin, signal });
    return walletMapBalance.parse({ balance: balance.balance });
  }
  const incoming = q.direction === "received";
  const page = await node.listTransactions({
    filter: incoming ? { affectedAddress: address } : { sender: address },
    startCheckpoint: q.start, endCheckpoint: q.before, limit: 24,
    ...(incoming ? { order: "ascending", after: q.cursor } : { order: "descending", before: q.cursor }),
    include: INCLUDE, signal,
  });
  const rows: WalletMapPage["rows"] = [];
  for (const { Transaction: tx } of page.transactions) {
    if (!tx) continue;
    const payments = paymentRows(tx);
    if (!incoming) rows.push(...payments.filter(row => row.from === address));
    else {
      const first = payments.find(row => row.to === address && row.coinType === SUI_COIN_TYPE);
      if (first) return walletMapPage.parse({ rows: [first], next: null });
    }
  }
  if (page.hasNextPage && (!page.endCursor || page.endCursor === q.cursor)) throw new SocialRouteError("service_unavailable");
  return walletMapPage.parse({ rows, next: page.hasNextPage ? page.endCursor : null });
}

/** Bound distinct misses even without Redis. A shared lookup outlives any one caller. */
export function walletMapReader(node: Node, limit: number, now = Date.now,
  archive: Archive = new SuiGraphQLClient({ network: "mainnet", url: "https://graphql.mainnet.sui.io/graphql" })): Read {
  let starts: number[] = [];
  let active = 0;
  const start = () => {
    const time = now();
    starts = starts.filter(at => time - at < 1000);
    if (starts.length >= limit) throw new SocialRouteError("service_unavailable");
    starts.push(time);
  };
  const first = initialFunding(archive, start);
  return async (address, query) => {
    if (active >= limit) throw new SocialRouteError("service_unavailable");
    // A first funder read waits for the index's range, so it counts each call when it makes it.
    if (!wantsFirst(query)) start();
    active++;
    try {
      const signal = AbortSignal.timeout(6000);
      if (wantsFirst(query)) return await first(address, signal);
      return await load(node, address, query, signal);
    } catch {
      throw new SocialRouteError("service_unavailable");
    } finally {
      active--;
    }
  };
}

export function createWalletMapRoute(kit: SocialRouteKit, read: Read, shared?: SharedPublicRead) {
  const cache = createReadCache<Awaited<ReturnType<Read>>>(SHARED_READ_TTL_MS, 512);
  return kit.route(
    { name: "GET /api/social/wallets/{address}/map", auth: "none", bucket: "social_read", cache: "public-fresh" },
    async ctx => {
      if (!ctx.trading) throw new SocialRouteError("not_found");
      const { pathname, searchParams } = new URL(ctx.request.url);
      const address = routeParams(SOCIAL_WALLET_MAP_PATH, pathname)?.address;
      const query = parameters.safeParse(Object.fromEntries(searchParams)).data;
      if (!isSuiAddress(address) || !query || searchParams.size !== Object.keys(query).length) {
        throw new SocialRouteError("invalid_parameter");
      }
      const key = "wallet-map:v2:" + address + ":" + JSON.stringify(query);
      return ctx.json(await cache.read(key, sharedLoad(shared, key, () => read(address, query))));
    },
  );
}
