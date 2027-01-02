import { socialCoinThesesRoutes } from "../modules/social/coin-theses/runtime.ts";
import { socialHomeRoutes } from "../modules/social/home/runtime.ts";
import { socialPortfolioRoute } from "../modules/social/portfolio/runtime.ts";
import { socialPublicPortfolioRoute } from "../modules/social/portfolio/public-runtime.ts";
import { socialPnlRoutes } from "../modules/social/portfolio/pnl-runtime.ts";
import { socialWalletMapRoute, socialGroupActivityRoute, socialWalletPageRoute, socialRoutedTradesRoute, socialWalletTradesRoute } from "../modules/social/portfolio/wallet-page-runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

export const SOCIAL_HOME_HANDLERS = {
  "social.home.smart-money": (request, { client }) => socialHomeRoutes().SMART_MONEY(request, client),
  "social.home.trader-profiles": (request, { client }) => socialHomeRoutes().TRADER_PROFILES(request, client),
  "social.home.trade-trader": (request, { client }) => socialHomeRoutes().TRADE_TRADER(request, client),
  "social.home": (request, { client }) => socialHomeRoutes().DISCOVER(request, client),
  "app.home": (request, { client }) => socialHomeRoutes().APP_HOME(request, client),
  "social.home.coins": (request, { client }) => socialHomeRoutes().COINS(request, client),
  "social.home.traders": (request, { client }) => socialHomeRoutes().TRADERS(request, client),
  "social.home.traders.week": (request, { client }) => socialHomeRoutes().WEEK_TRADERS(request, client),
  "social.home.activity": (request, { client }) => socialHomeRoutes().ACTIVITY(request, client),
  "social.home.discussion": (request, { client }) => socialHomeRoutes().DISCUSSION(request, client),
  "social.home.following": (request, { client }) => socialHomeRoutes().FOLLOWING(request, client),
  "social.home.market": (request, { client }) => socialHomeRoutes().MARKET(request, client),
  "social.home.holders": (request, { client }) => socialHomeRoutes().HOLDERS(request, client),
  "social.home.trades": (request, { client }) => socialHomeRoutes().TRADES(request, client),
  "social.home.my_trades": (request, { client }) => socialHomeRoutes().MY_TRADES(request, client),
  "social.home.theses": (request, { client }) => socialCoinThesesRoutes().LIST(request, client),
  "social.home.theses.holdings": (request, { client }) => socialCoinThesesRoutes().HOLDINGS(request, client),
  "social.home.theses.eligibility": (request, { client }) => socialCoinThesesRoutes().ELIGIBILITY(request, client),
  "social.home.theses.create": (request, { client }) => socialCoinThesesRoutes().CREATE(request, client),
  "social.home.theses.following": (request, { client }) => socialCoinThesesRoutes().FOLLOWING(request, client),
  "social.home.theses.delete": (request, { client }) => socialCoinThesesRoutes().DELETE(request, client),
  "social.home.theses.report": (request, { client }) => socialCoinThesesRoutes().REPORT(request, client),
  "social.portfolio": (request, { client }) => socialPortfolioRoute().GET(request, client),
  "social.portfolio.coins": (request, { client }) => socialPortfolioRoute().COINS(request, client),
  "social.portfolio.position": (request, { client }) => socialPortfolioRoute().POSITION(request, client),
  "social.account.history": (request, { client }) => socialPortfolioRoute().ACTIVITY(request, client),
  "social.portfolio.history": (request, { client }) => socialPortfolioRoute().HISTORY(request, client),
  "social.pnl": (request, { client }) => socialPnlRoutes().GET(request, client),
  "social.portfolio.public": (request, { client }) => socialPublicPortfolioRoute().GET(request, client),
  "social.portfolio.public.history": (request, { client }) => socialPublicPortfolioRoute().HISTORY(request, client),
  "social.pnl.public": (request, { client }) => socialPnlRoutes().PUBLIC(request, client),
  "social.coin.group-activity": (request, { client }) => socialGroupActivityRoute()(request, client),
  "social.wallet.map": (request, { client }) => socialWalletMapRoute()(request, client),
  "social.wallet.trades": (request, { client }) => socialWalletTradesRoute()(request, client),
  "social.wallet.routed-trades": (request, { client }) => socialRoutedTradesRoute()(request, client),
  "social.wallet.page": (request, { client }) => socialWalletPageRoute().GET(request, client),
} satisfies PrivateHandlers;
