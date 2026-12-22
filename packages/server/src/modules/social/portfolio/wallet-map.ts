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
type Payment = Pick<SuiClientTypes.Transaction<{ balanceChanges: true }>, "sender" | "balanceChanges" | "digest" | "checkpoint" | "timestampMs">;

/** Never interpret a swap, pool interaction or gas sponsorship as a direct payment. */
export function simpleSend(commands: readonly SuiClientTypes.TransactionCommand[]) {
  return commands.length > 0 && commands.every(command => {
    if (command.$kind !== "MoveCall") return ["SplitCoins", "MergeCoins", "TransferObjects"].includes(command.$kind);
    const call = command.MoveCall;
    return /^0x0*2$/.test(call.package) && ["transfer::public_transfer", "coin::send_funds", "balance::send_funds", "coin::redeem_funds",
      "balance::redeem_funds", "funds_accumulator::withdrawal_split"].includes(call.module + "::" + call.function);
  });
}

export function paymentRows(tx: Payment): WalletMapPage["rows"] {
  const { sender, balanceChanges, digest, timestampMs, checkpoint } = tx;
  if (!checkpoint || !timestampMs) return [];
  const debits = new Set(balanceChanges.filter(c => c.address === sender && BigInt(c.amount) < 0n).map(c => c.coinType));
  return balanceChanges.flatMap(({ address, amount, coinType }) => {
    if (address === sender || BigInt(amount) <= 0n || !debits.has(coinType)) return [];
    return [{ from: sender, to: address, coinType, amount, digest, timestampMs, checkpoint: Number(checkpoint) }];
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

// The full node prunes checkpoints. Only the very first affected transaction
// on a genesis-covered index can establish an initial direct SUI payment.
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
      filter: { affectedAddress: address }, order: "ascending", limit: 1,
      include: { transaction: true, balanceChanges: true }, signal,
    });
    const tx = page.transactions[0]?.Transaction;
    if (!tx && (page.hasNextPage || page.transactions.length)) throw new SocialRouteError("service_unavailable");
    const rows = tx && tx.status.success && tx.transaction.gasData.owner === tx.sender && simpleSend(tx.transaction.commands)
      ? paymentRows(tx).filter(row => row.to === address && row.coinType === SUI_COIN_TYPE) : [];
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
    include: { transaction: true, balanceChanges: true }, signal,
  });
  const rows: WalletMapPage["rows"] = [];
  for (const { Transaction: tx } of page.transactions) {
    if (!tx || tx.transaction.gasData.owner !== tx.sender || !simpleSend(tx.transaction.commands)) continue;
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
