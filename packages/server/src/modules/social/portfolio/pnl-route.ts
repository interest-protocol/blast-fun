import { coinTypeSchema } from "@blast/core/modules/presale/contracts/primitives.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { profileCallsignParameter } from "@blast/server/modules/social/profiles/route.ts";
import { readPublicPortfolioOwner } from "@blast/server/modules/social/portfolio/public-route.ts";
import { portfolioWallets } from "@blast/server/modules/social/portfolio/portfolio-wallets.ts";
import { readPeriodPnl } from "./pnl-period.ts";
import { readPnlReplay, type ReplayRequest } from "./pnl-replay.ts";
import type { PublicReplayReader } from "./public-replay.ts";
import { PNL_REPLAY_RANGES, PNL_REPLAY_TRADES } from "@blast/core/modules/social/contracts/pnl.ts";
import { readLifetimePnl } from "@blast/server/modules/social/portfolio/pnl.ts";

export type SocialPnlDependencies = Readonly<{
  kit: SocialRouteKit;
  wallets: SocialAccountWalletLister;
  /** Primary: the owner and public profile use the same indexed wallet history. */
  database: () => ReadableDatabase;
  /** The replica: a card on a profile, for anyone. */
  publicReplay: PublicReplayReader;
  now?: () => number;
}>;

/** `replay=1w|1m|all` for the portfolio or `replay=coin&coin=<type>`, with `trade=all|open|closed` for one of its positions. */
export function replayRequest(params: URLSearchParams): ReplayRequest {
  const replay = params.get("replay");
  const range = PNL_REPLAY_RANGES.find(value => value === replay);
  const coin = params.get("coin");
  const single = params.getAll("replay").length === 1 && !params.has("period") && !params.has("card");
  if (single && range && !params.has("coin") && !params.has("trade")) return { range };
  if (single && replay === "coin" && coin !== null && params.getAll("coin").length === 1 && coinTypeSchema.safeParse(coin).success) {
    if (!params.has("trade")) return { coin };
    const trade = PNL_REPLAY_TRADES.find(value => value === params.get("trade"));
    if (trade && params.getAll("trade").length === 1) return { coin, trade };
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: "trade" } });
  }
  throw new SocialRouteError("invalid_parameter", { extra: { parameter: replay === "coin" ? "coin" : "replay" } });
}

/** Accept the previous explicit scope, but never let a caller opt into test markets. */
export function livePnlMarkets(params: URLSearchParams) {
  const values = params.getAll("markets");
  if (values.length === 0) return true;
  if (values.length === 1 && values[0] === "live") return true;
  throw new SocialRouteError("invalid_parameter", { extra: { parameter: "markets" } });
}

export function createSocialPnlRoutes({ kit, wallets, database, publicReplay, now = Date.now }: SocialPnlDependencies) {
  return Object.freeze({
    GET: kit.route(
      { name: "GET /api/social/me/pnl", auth: "account", account: "required", bucket: "social_read", cache: "private" },
      async (context) => {
        if (!context.account) throw new TypeError("The kit loads the required account.");
        const params = new URL(context.request.url).searchParams;
        const live = livePnlMarkets(params);
        const scope = await portfolioWallets(wallets, context.account.account_id, params);
        if (params.has("replay")) {
          return context.json(await readPnlReplay(database(), scope.wallets.map(wallet => wallet.address), now(), replayRequest(params), live));
        }
        if (params.has("period")) {
          const period = params.get("period");
          if (scope.selected || params.has("card") || params.getAll("period").length !== 1 || (period !== "1w" && period !== "1m")) {
            throw new SocialRouteError("invalid_parameter", { extra: { parameter: "period" } });
          }
          // `estimate=1` adds the total over the coins Blast can value (`periodPnlWithEstimateSchema`).
          const estimate = params.getAll("estimate");
          if (estimate.length > 1 || (estimate.length === 1 && estimate[0] !== "1")) {
            throw new SocialRouteError("invalid_parameter", { extra: { parameter: "estimate" } });
          }
          return context.json(await readPeriodPnl(database(), scope.wallets.map(wallet => wallet.address), now(), period, estimate.length === 1, live));
        }
        if (params.has("card")) {
          if (scope.selected !== null || params.getAll("card").length !== 1 || params.get("card") !== "portfolio") {
            throw new SocialRouteError("invalid_parameter", { extra: { parameter: "card" } });
          }
          return context.json({ ...await readLifetimePnl(database(), scope.wallets, now(), "portfolio", live), card: "portfolio" });
        }
        const pnl = await readLifetimePnl(database(), scope.wallets, now(), scope.selected ? "wallet" : "summary", live);
        return context.json(scope.selected === null ? pnl : { ...pnl, wallet: scope.selected });
      },
    ),
    PUBLIC: kit.route(
      { name: "GET /api/social/profiles/{callsign}/pnl", auth: "none", bucket: "social_read_portfolio", cache: "public-fresh" },
      async (context) => {
        const callsign = profileCallsignParameter(context.request, "/pnl");
        const owner = await readPublicPortfolioOwner(database(), callsign);
        if (!owner) throw new SocialRouteError("not_found");
        if (owner.private || !owner.portfolio_public) throw new SocialRouteError("portfolio_private");
        const params = new URL(context.request.url).searchParams;
        const linked = await wallets.wallets(owner.account_id);
        if (params.has("replay")) return context.json(await publicReplay(linked.map(wallet => wallet.address), params));
        return context.json(await readLifetimePnl(database(), linked, now(), "summary", livePnlMarkets(params)));
      },
    ),
  });
}
