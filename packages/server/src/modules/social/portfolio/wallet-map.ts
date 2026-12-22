import type { SuiClientTypes } from "@mysten/sui/client";
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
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

/** What each address gained or lost, by coin, with the gas payer's fee put back: a sponsor's fee is not a payment. */
function netChanges({ balanceChanges, effects, transaction }: Transaction) {
  const { computationCost, storageCost, storageRebate } = effects.gasUsed;
  const net = new Map<string, Map<string, bigint>>();
  const add = (coin: string, owner: string, amount: bigint) => {
    const owners = net.get(coin) ?? new Map<string, bigint>();
    net.set(coin, owners.set(owner, (owners.get(owner) ?? 0n) + amount));
  };
  for (const { coinType, address, amount } of balanceChanges) add(coinType, address, BigInt(amount));
  if (transaction.gasData.owner) add(SUI_COIN_TYPE, transaction.gasData.owner, BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate));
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
const FIRST_PAGE = 10;

// The full node prunes checkpoints. Only a genesis-covered index can establish who first sent a wallet SUI, and only
// before the wallet acted or got SUI any other way. Coins it was sent before that prove nothing and are skipped.
function firstFunding(address: string, transactions: readonly { Transaction?: Transaction; FailedTransaction?: Pick<Transaction, "sender"> }[]) {
  for (const { Transaction: tx, FailedTransaction: failed } of transactions) {
    if (failed?.sender === address) return [];
    if (!tx) continue;
    const paid = paymentRows(tx).find(row => row.to === address && row.coinType === SUI_COIN_TYPE);
    if (paid) return BigInt(paid.amount) >= FUNDING ? [paid] : [];
    if (tx.sender === address || tx.balanceChanges.some(change => change.address === address && change.coinType === SUI_COIN_TYPE && BigInt(change.amount) > 0n)) return [];
  }
  return [];
}

function initialFunding(archive: Archive) {
  const ranges = createReadCache<boolean>(60_000, 1);
  return async (address: string, signal: AbortSignal) => {
    await ranges.read("affectedAddress", async () => {
      coverage.parse(await archive.query({ query: `query WalletCoverage {
        chainIdentifier
        serviceConfig { availableRange(type: "Query", field: "transactions", filters: ["affectedAddress"]) {
          first { sequenceNumber }
        } }
      }`, signal }));
      return true;
    });
    const page = await archive.core.listTransactions({
      filter: { affectedAddress: address }, order: "ascending", limit: FIRST_PAGE, include: INCLUDE, signal,
    });
    if (page.hasNextPage && !page.transactions.length) throw new SocialRouteError("service_unavailable");
    const rows = firstFunding(address, page.transactions);
    return walletMapPage.parse({ rows, next: null });
  };
}

async function load(node: Node, address: string, q: Exclude<Query, { direction: "first" }>, signal: AbortSignal) {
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
  const first = initialFunding(archive);
  let starts: number[] = [];
  let active = 0;
  return async (address, query) => {
    const time = now();
    starts = starts.filter(start => time - start < 1000);
    if (active >= limit || starts.length >= limit) throw new SocialRouteError("service_unavailable");
    starts.push(time);
    active++;
    try {
      const signal = AbortSignal.timeout(6000);
      if ("direction" in query && query.direction === "first") return await first(address, signal);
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
      const key = "wallet-map:v1:" + address + ":" + JSON.stringify(query);
      return ctx.json(await cache.read(key, sharedLoad(shared, key, () => read(address, query))));
    },
  );
}
