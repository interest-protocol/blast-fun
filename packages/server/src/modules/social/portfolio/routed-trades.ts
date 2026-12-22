import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import { z } from "zod";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { SOCIAL_ROUTED_TRADES_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import { ROUTED_LIMIT, routedTradesSchema, type RoutedTrades } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { createReadCache, sharedLoad, SHARED_READ_TTL_MS, type SharedPublicRead } from "../read-cache.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";
import { reconcileSwap, ROUTER_EVENT } from "./reconcile-swap.ts";
import { bundleReader } from "./routed-bundle.ts";
import { historyReader, type FetchPage } from "./routed-history.ts";

const fields = `pageInfo { startCursor hasPreviousPage }
    nodes { transaction {
      digest sender { address } gasInput { gasSponsor { address } }
      effects {
        status timestamp checkpoint { sequenceNumber }
        gasEffects { gasSummary { computationCost storageCost storageRebate } }
        balanceChanges(first: 15) {
          pageInfo { hasNextPage }
          nodes { owner { address } coinType { repr } amount }
        }
        events(first: 12) {
          pageInfo { hasNextPage }
          nodes { contents { type { repr } json } }
        }
      }
    } }`;
const query = `query RoutedTrades($wallet: SuiAddress!, $before: String) {
  events(last: ${ROUTED_LIMIT}, before: $before, filter: { sender: $wallet, type: "${ROUTER_EVENT}" }) {
${fields}
  }
}`;

const cursor = z.string().min(1).max(320).regex(/^[A-Za-z0-9+/_-]+={0,2}$/);
const page = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({ events: z.object({
    pageInfo: z.object({ startCursor: cursor.nullable(), hasPreviousPage: z.boolean() }),
    nodes: z.array(z.object({ transaction: z.object({ digest: z.string() }).passthrough() })).max(ROUTED_LIMIT),
  }) }),
});

function invalid(parameter: string): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter } });
}

function parsePage(address: string, params: URLSearchParams) {
  if (!params.size) return null;
  const raw = params.get("before");
  if (params.size !== 1 || !raw?.startsWith(address + ".")) invalid("before");
  return cursor.safeParse(raw.slice(address.length + 1)).data ?? invalid("before");
}

export function routedPage(raw: unknown, address: string, before: string | null): RoutedTrades {
  const events = page.safeParse(raw).data?.data.events;
  if (!events) throw new SocialRouteError("service_unavailable");
  const { nodes, pageInfo: { startCursor, hasPreviousPage } } = events;
  if (hasPreviousPage && (!nodes.length || !startCursor || startCursor === before)) {
    throw new SocialRouteError("service_unavailable");
  }
  const trades: RoutedTrades["trades"] = [];
  const seen = new Set<string>();
  for (const { transaction } of nodes.reverse()) {
    if (seen.has(transaction.digest)) continue;
    seen.add(transaction.digest);
    const swap = reconcileSwap(transaction, address);
    if (swap) trades.push(swap);
  }
  return routedTradesSchema.parse({
    address, scope: "single_router_receipts", trades, skipped: nodes.length - trades.length,
    next: hasPreviousPage ? address + "." + startCursor : null,
  });
}

// One page per explicit request. Bound distinct misses even when Redis is down.
export function archiveReader(limit: number, now = Date.now, client: Pick<SuiGraphQLClient, "query"> = new SuiGraphQLClient({
  network: "mainnet", url: "https://graphql.mainnet.sui.io/graphql",
})): FetchPage {
  let active = 0;
  let starts: number[] = [];
  return async (wallet, before, document = query) => {
    const time = now();
    starts = starts.filter((start) => time - start < 1000);
    if (active >= limit || starts.length >= limit) throw new SocialRouteError("service_unavailable");
    starts.push(time);
    active++;
    try {
      return await client.query({ query: document, variables: { wallet, before }, signal: AbortSignal.timeout(2500) });
    } catch {
      throw new SocialRouteError("service_unavailable");
    } finally {
      active--;
    }
  };
}

export function createRoutedTradesRoute(kit: SocialRouteKit, fetchPage: FetchPage, shared?: SharedPublicRead, database?: () => ReadableDatabase) {
  const bundle = bundleReader(database);
  const history = historyReader(fetchPage, fields, shared, Date.now, database);
  const cache = createReadCache<RoutedTrades>(SHARED_READ_TTL_MS, 128);
  return kit.route(
    { name: "GET /api/social/wallets/{address}/routed-trades", auth: "none", bucket: "social_read_portfolio", cache: "public-fresh" },
    async (ctx) => {
      if (!ctx.trading) throw new SocialRouteError("not_found");
      const url = new URL(ctx.request.url);
      const address = routeParams(SOCIAL_ROUTED_TRADES_PATH, url.pathname)?.address;
      if (!isSuiAddress(address)) invalid("address");
      if (url.searchParams.has("bundle")) {
        const cut = url.searchParams.get("history");
        if (!cut || url.searchParams.size !== 2 || url.searchParams.get("bundle") !== "1") invalid("bundle");
        return ctx.json(await bundle(await history(address, new URLSearchParams({ history: cut }))));
      }
      if (url.searchParams.has("history")) return ctx.json(await history(address, url.searchParams));
      const before = parsePage(address, url.searchParams);
      const key = "routed:v1:" + address + "." + (before ?? "");
      const load = async () => routedPage(await fetchPage(address, before), address, before);
      return ctx.json(await cache.read(key, sharedLoad(shared, key, load)));
    },
  );
}
