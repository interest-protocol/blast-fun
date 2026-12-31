import { z } from "zod";

import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PAD_AMONG, PAD_COIN_WALLETS_MAX, padAmongRead, type PadAmong } from "@blast/core/modules/launchpad-contract/pads.ts";
import { FOLLOWING_PAD_PATHS } from "@blast/core/modules/social/contracts/following-pads.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { MARKET_BODY_LIMIT_BYTES, marketQuery, type MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { readFollowedWallets, type NamedWallets } from "../known-buys/read.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";

const TIMEOUT_MS = 3_000;

const pageSchema = z.looseObject({});
const tradesPageSchema = z.looseObject({ trades: z.array(z.looseObject({ trader: z.string().nullable(), timestamp_ms: z.number() })) });

/** A trade from before its wallet was linked and shared is not said to be that person's (the naming rule). A page can come out short: `next_before` says if there is more. */
function namedTrades(page: unknown, wallets: NamedWallets): unknown {
  const { trades, ...rest } = tradesPageSchema.parse(page);
  return { ...rest, trades: trades.filter(({ trader, timestamp_ms: at }) => trader !== null && at >= (wallets.get(trader)?.fromMs ?? Number.POSITIVE_INFINITY)) };
}

const noRouteSchema = z.object({ error: z.object({ message: z.literal("no such route") }) });

/** blast-infra answers `not_found` for a coin it doesn't know and for a list it doesn't have yet. Its message tells which (`no_route`). */
function lacksRoute(text: string): boolean {
  try {
    return noRouteSchema.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}

/**
 * `GET /api/social/me/following/pads/coins/{launch_id}/{trades|holders|traders}` (`contracts/following-pads.ts`). The
 * follows come from the primary, so one just written counts. `not_found` says only that there is no such list here
 * yet: the page then doesn't offer it. A coin that isn't there is `coin_not_found`.
 */
export function createFollowingPadRoutes({ kit, primary, upstream }: Readonly<{
  kit: SocialRouteKit;
  primary: () => ReadableDatabase;
  upstream: () => MarketUpstream;
}>) {
  async function read({ path, body }: Readonly<{ path: string; body: string }>, launchPath: string): Promise<unknown> {
    const { origin, fetch, visible } = upstream();
    if (visible && !(await visible(new URL(launchPath, origin)))) throw new SocialRouteError("coin_not_found");
    const response = await fetch(new URL(path, origin), {
      method: "POST", cache: "no-store", headers: { accept: "application/json", "content-type": "application/json" }, body, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await readBoundedText(response, MARKET_BODY_LIMIT_BYTES);
    if (response.status === 404) throw new SocialRouteError(text !== null && lacksRoute(text) ? "not_found" : "coin_not_found");
    if (response.status === 400) throw new SocialRouteError("invalid_parameter");
    if (response.status !== 200 || text === null) throw new Error(`The coin's list answered ${response.status}.`);
    return pageSchema.parse(JSON.parse(text));
  }

  const route = (list: PadAmong) => kit.route(
    { name: `GET ${FOLLOWING_PAD_PATHS[list]}`, auth: "account", account: "required", bucket: "social_read", cache: "private" },
    async (context) => {
      if (!context.trading) throw new SocialRouteError("not_found");
      const url = new URL(context.request.url);
      const launchId = routeParams(FOLLOWING_PAD_PATHS[list], url.pathname)?.launch_id ?? "";
      const readOf = (wallets: readonly string[]) => {
        try {
          return padAmongRead(list, launchId, wallets, marketQuery(url.searchParams, Object.keys(PAD_AMONG[list]).filter((name) => name !== "trader")));
        } catch {
          throw new SocialRouteError("invalid_parameter");
        }
      };
      readOf([]);
      const wallets = await readFollowedWallets(primary(), context.account!.account_id, list === "trades" ? "trades" : "holdings");
      const page = await read(readOf([...wallets.keys()].slice(0, PAD_COIN_WALLETS_MAX)), `/v1/pads/coins/${launchId}`).catch((error: unknown) => {
        throw error instanceof SocialRouteError ? error : new SocialRouteError("service_unavailable");
      });
      return context.json(list === "trades" ? namedTrades(page, wallets) : page);
    },
  );
  return Object.freeze({ trades: route("trades"), holders: route("holders"), traders: route("traders") });
}
