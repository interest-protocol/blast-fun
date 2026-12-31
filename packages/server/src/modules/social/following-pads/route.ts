import { z } from "zod";

import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PAD_AMONG, PAD_WALLETS_MAX, padAmongRead, padLedgerPage, plainPadTrade, tellsOfWallets, type PadAmong, type PadLedgerPage, type PadWallet } from "@blast/core/modules/launchpad-contract/pads.ts";
import { FOLLOWING_PAD_PATHS, MY_PAD_TRADES_PATH } from "@blast/core/modules/social/contracts/following-pads.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { MARKET_BODY_LIMIT_BYTES, marketQuery, type MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { readFollowedWallets, readOwnWallets } from "../known-buys/read.ts";
import type { SocialRequestContext, SocialRouteKit } from "../route-kit/route.ts";

const TIMEOUT_MS = 3_000;

/** What blast-infra says of a list or a request that this version of it doesn't have. */
const UNKNOWN_THERE = z.object({ error: z.object({ message: z.enum(["no such route", "invalid pad trades request"]) }) });

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** What each list says when it is about nobody. */
const NOBODY = {
  trades: { trades: [], next_before: null },
  holders: { holders: [], total: 0, next_offset: null },
  traders: { traders: [], total: 0, next_offset: null, wallet: null },
} as const satisfies Record<PadAmong, unknown>;

/** A wallet to list, and whether the caller may see what it holds and made. */
type ListedWallet = PadWallet & Readonly<{ shares: boolean }>;
/** `told` says that the list tells what its wallets hold or made: then only those that share it belong there. */
type Among = Readonly<{ list: PadAmong; path: (typeof FOLLOWING_PAD_PATHS)[PadAmong] | typeof MY_PAD_TRADES_PATH; wallets: (accountId: string, told: boolean) => Promise<readonly ListedWallet[]> }>;

/**
 * The one place every list of people passes on its way out: whoever keeps their portfolio to themselves is in it with
 * their plain trades alone. The ranking's own `wallet` row is the caller's, or that of someone in the list who shares.
 * A block changes nothing here, on purpose: who shares, shares with everyone, also signed out. Whether one hides people
 * is a rule for all of Blast that is still to be made.
 */
function asShared(list: PadAmong, answered: PadLedgerPage, wallets: readonly ListedWallet[], own: readonly string[]): PadLedgerPage {
  const sharing = new Set(wallets.filter(({ shares }) => shares).map(({ address }) => address));
  const { wallet } = answered as { wallet?: Readonly<{ address: string }> | null };
  const page = list !== "traders" || (wallet && (sharing.has(wallet.address) || own.includes(wallet.address))) ? answered : { ...answered, wallet: null };
  const rows = page[list] as readonly Readonly<Record<string, unknown>>[] | null;
  if (rows === null) return page;
  const shares = (address: unknown) => typeof address === "string" && sharing.has(address);
  return {
    ...page,
    [list]: list === "trades" ? rows.map((row) => shares(row.trader) ? row : plainPadTrade(row)) : rows.filter((row) => shares(row.address)),
  };
}

/**
 * `GET /api/social/me/following/pads/coins/{launch_id}/{trades|holders|traders}` and
 * `GET /api/social/me/pads/coins/{launch_id}/trades` (`contracts/following-pads.ts`). The follows and the wallets come
 * from the primary, so one just written counts. `not_found` says only that there is no such list here yet: the page then
 * doesn't offer it. A coin that isn't there is `coin_not_found`.
 */
export function createFollowingPadRoutes({ kit, primary, upstream }: Readonly<{
  kit: SocialRouteKit;
  primary: () => ReadableDatabase;
  upstream: () => MarketUpstream;
}>) {
  async function read(list: PadAmong, sort: string | null, { path, body }: Readonly<{ path: string; body: string }>, launchPath: string): Promise<PadLedgerPage> {
    const { origin, fetch, visible } = upstream();
    if (visible && !(await visible(new URL(launchPath, origin)))) throw new SocialRouteError("coin_not_found");
    const response = await fetch(new URL(path, origin), {
      method: "POST", cache: "no-store", headers: { accept: "application/json", "content-type": "application/json" }, body, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await readBoundedText(response, MARKET_BODY_LIMIT_BYTES);
    const said = text === null ? undefined : parsed(text);
    if (response.status === 404 || response.status === 400) {
      if (UNKNOWN_THERE.safeParse(said).success) throw new SocialRouteError("not_found");
      throw new SocialRouteError(response.status === 404 ? "coin_not_found" : "invalid_parameter");
    }
    const page = response.status === 200 ? padLedgerPage(list, said, sort ?? undefined) : null;
    if (!page) throw new Error(`The coin's list answered ${response.status}.`);
    return page;
  }

  async function answer(context: SocialRequestContext, { list, path, wallets: walletsOf }: Among): Promise<Response> {
    if (!context.trading) throw new SocialRouteError("not_found");
    const url = new URL(context.request.url);
    const launchId = routeParams(path, url.pathname)?.launch_id ?? "";
    const readOf = (wallets: readonly PadWallet[], params = url.searchParams) => {
      try {
        return padAmongRead(list, launchId, wallets, marketQuery(params, Object.keys(PAD_AMONG[list]).filter((name) => name !== "trader")));
      } catch {
        throw new SocialRouteError("invalid_parameter");
      }
    };
    readOf([]);
    const wallets = await walletsOf(context.account!.account_id, tellsOfWallets(list, url.searchParams.get("label")));
    if (wallets.length > PAD_WALLETS_MAX) throw new SocialRouteError("following_too_many");
    const asked = url.searchParams.get("wallet");
    const own = asked === null ? [] : (await readOwnWallets(primary(), context.account!.account_id, PAD_WALLETS_MAX)).filter((address) => address === asked);
    // Ranking all of a coin's traders to list none of them is work for nothing, unless the caller's own rank is asked for.
    if (wallets.length === 0 && own.length === 0) return context.json({ wallets_checkpoint: null, ...NOBODY[list] });
    const params = new URLSearchParams(url.searchParams);
    // Nobody else's row is even asked for.
    if (own.length === 0 && !wallets.some(({ address, shares }) => shares && address === asked)) params.delete("wallet");
    const page = await read(list, params.get("sort"), readOf(wallets, params), `/v1/pads/coins/${launchId}`).catch((error: unknown) => {
      throw error instanceof SocialRouteError ? error : new SocialRouteError("service_unavailable");
    });
    return context.json(asShared(list, page, wallets, own));
  }

  const route = (among: Among) => kit.route(
    { name: `GET ${among.path}`, auth: "account", account: "required", bucket: "social_read_coin_wallets", cache: "private" },
    (context) => answer(context, among),
  );
  const following = (list: PadAmong) => route({
    list, path: FOLLOWING_PAD_PATHS[list],
    wallets: async (accountId, told) => {
      const named = await readFollowedWallets(primary(), accountId, told ? "holdings" : "trades", PAD_WALLETS_MAX + 1);
      return [...named].map(([address, { fromMs, shares }]) => ({ address, fromMs, shares }));
    },
  });
  const mine = route({
    list: "trades", path: MY_PAD_TRADES_PATH,
    wallets: async (accountId) => (await readOwnWallets(primary(), accountId, PAD_WALLETS_MAX + 1)).map((address) => ({ address, fromMs: 0, shares: true })),
  });
  return Object.freeze({ trades: following("trades"), holders: following("holders"), traders: following("traders"), mine });
}
