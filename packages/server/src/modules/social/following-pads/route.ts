import { z } from "zod";

import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PAD_AMONG, PAD_COIN_WALLETS_MAX, padAmongRead, plainPadTrade, tellsOfWallets, type PadAmong } from "@blast/core/modules/launchpad-contract/pads.ts";
import { FOLLOWING_PAD_PATHS, MY_PAD_TRADES_PATH } from "@blast/core/modules/social/contracts/following-pads.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { MARKET_BODY_LIMIT_BYTES, marketQuery, type MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { readFollowedWallets, readOwnWallets, type FollowedWallets } from "../known-buys/read.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";

const TIMEOUT_MS = 3_000;

const pageSchema = z.looseObject({});
const tradesPageSchema = z.looseObject({ trades: z.array(z.looseObject({ trader: z.string().nullable(), timestamp_ms: z.number() })) });

/**
 * A trade from before its wallet was linked and shared is not said to be that person's (the naming rule). A page can come
 * out short: `next_before` says if there is more. Whoever keeps their portfolio to themselves is in it with the plain trade alone.
 */
function namedTrades(page: unknown, wallets: FollowedWallets): unknown {
  const { trades, ...rest } = tradesPageSchema.parse(page);
  return { ...rest, trades: trades.flatMap((trade) => {
    const wallet = trade.trader === null ? undefined : wallets.get(trade.trader);
    return !wallet || trade.timestamp_ms < wallet.fromMs ? [] : [wallet.shares ? trade : { ...plainPadTrade(trade), withheld: true }];
  }) };
}

/** What blast-infra says of a list or a request that this version of it doesn't have. */
const unknownThereSchema = z.object({ error: z.object({ message: z.enum(["no such route", "invalid pad trades request"]) }) });

/** blast-infra answers `not_found` for a coin it doesn't know and for a list it doesn't have yet, and a 400 for a filter it doesn't know. Its message tells which. */
function lacksList(text: string): boolean {
  try {
    return unknownThereSchema.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}

/**
 * `GET /api/social/me/following/pads/coins/{launch_id}/{trades|holders|traders}` and
 * `GET /api/social/me/pads/coins/{launch_id}/trades` (`contracts/following-pads.ts`). The follows and the wallets come
 * from the primary, so one just written counts. `not_found` says only that there is no such list here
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
    if (response.status === 404 || response.status === 400) {
      if (text !== null && lacksList(text)) throw new SocialRouteError("not_found");
      throw new SocialRouteError(response.status === 404 ? "coin_not_found" : "invalid_parameter");
    }
    if (response.status !== 200 || text === null) throw new Error(`The coin's list answered ${response.status}.`);
    return pageSchema.parse(JSON.parse(text));
  }

  const route = (list: PadAmong, path: (typeof FOLLOWING_PAD_PATHS)[PadAmong] | typeof MY_PAD_TRADES_PATH, pageOf: (accountId: string, ask: (wallets: readonly string[]) => Promise<unknown>, label: string | null) => Promise<unknown>) => kit.route(
    { name: `GET ${path}`, auth: "account", account: "required", bucket: "social_read", cache: "private" },
    async (context) => {
      if (!context.trading) throw new SocialRouteError("not_found");
      const url = new URL(context.request.url);
      const launchId = routeParams(path, url.pathname)?.launch_id ?? "";
      const readOf = (wallets: readonly string[]) => {
        try {
          return padAmongRead(list, launchId, wallets, marketQuery(url.searchParams, Object.keys(PAD_AMONG[list]).filter((name) => name !== "trader")));
        } catch {
          throw new SocialRouteError("invalid_parameter");
        }
      };
      readOf([]);
      return context.json(await pageOf(context.account!.account_id, (wallets) => read(readOf(wallets), `/v1/pads/coins/${launchId}`).catch((error: unknown) => {
        throw error instanceof SocialRouteError ? error : new SocialRouteError("service_unavailable");
      }), url.searchParams.get("label")));
    },
  );
  const following = (list: PadAmong) => route(list, FOLLOWING_PAD_PATHS[list], async (accountId, ask, label) => {
    const wallets = await readFollowedWallets(primary(), accountId, tellsOfWallets(list, label) ? "holdings" : "trades");
    // A list that leaves some of them out would pass for all of them.
    if (wallets.size > PAD_COIN_WALLETS_MAX) throw new SocialRouteError("following_too_many");
    const page = await ask([...wallets.keys()]);
    return list === "trades" ? namedTrades(page, wallets) : page;
  });
  const mine = route("trades", MY_PAD_TRADES_PATH, async (accountId, ask) => ask(await readOwnWallets(primary(), accountId, PAD_COIN_WALLETS_MAX)));
  return Object.freeze({ trades: following("trades"), holders: following("holders"), traders: following("traders"), mine });
}
