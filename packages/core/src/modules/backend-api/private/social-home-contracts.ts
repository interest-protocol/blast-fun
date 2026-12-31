import type { PrivateRouteContract } from "../private-routes.ts";
import type { RoutePath } from "../route-path.ts";

export const SOCIAL_PROFILE_PORTFOLIO_PATH = "/api/social/profiles/:callsign/portfolio" satisfies RoutePath;
export const SOCIAL_PROFILE_PORTFOLIO_HISTORY_PATH = "/api/social/profiles/:callsign/portfolio/history" satisfies RoutePath;
export const SOCIAL_PROFILE_PNL_PATH = "/api/social/profiles/:callsign/pnl" satisfies RoutePath;
export const SOCIAL_WALLET_PAGE_PATH = "/api/social/wallets/:address" satisfies RoutePath;

export const SOCIAL_THESIS_PATH = "/api/social/me/home/theses/:thesis_id" satisfies RoutePath;
export const SOCIAL_THESIS_REPORTS_PATH = "/api/social/home/theses/:thesis_id/reports" satisfies RoutePath;
export const SOCIAL_GROUP_ACTIVITY_PATH = "/api/social/coins/:coin/group-activity" satisfies RoutePath;
export const SOCIAL_GROUP_ACTIVITY_BODY_BYTES = 16_384;
export const SOCIAL_WALLET_MAP_PATH = "/api/social/wallets/:address/map" satisfies RoutePath;
export const SOCIAL_WALLET_TRADES_PATH = "/api/social/wallets/:address/trades" satisfies RoutePath;
export const SOCIAL_ROUTED_TRADES_PATH = "/api/social/wallets/:address/routed-trades" satisfies RoutePath;

const METHODS: readonly PrivateRouteContract[] = [
  { id: "social.home.smart-money", method: "GET", path: "/api/social/home/smart-money", maxBodyBytes: 0 },
  { id: "social.home.trader-profiles", method: "GET", path: "/api/social/home/trader-profiles", maxBodyBytes: 0 },
  { id: "social.home.trade-trader", method: "GET", path: "/api/social/home/trade/:activity_id/trader", maxBodyBytes: 0 },
  { id: "social.home", method: "GET", path: "/api/social/home", maxBodyBytes: 0, ssrRead: true },
  // The app Home (`APP_HOME_PATH` in `contracts/app-home.ts`); the web serves it with the social surface.
  { id: "app.home", method: "GET", path: "/api/app/home", maxBodyBytes: 0, ssrRead: true },
  { id: "social.home.coins", method: "GET", path: "/api/social/home/coins", maxBodyBytes: 0, ssrRead: true },
  { id: "social.home.traders", method: "GET", path: "/api/social/home/traders", maxBodyBytes: 0, ssrRead: true },
  // Traders to follow, for one reader (`contracts/week-traders.ts`).
  { id: "social.home.traders.week", method: "GET", path: "/api/social/home/traders/week", maxBodyBytes: 0 },
  { id: "social.home.activity", method: "GET", path: "/api/social/home/activity", maxBodyBytes: 0 },
  { id: "social.home.discussion", method: "GET", path: "/api/social/home/discussion", maxBodyBytes: 0 },
  { id: "social.home.following", method: "POST", path: "/api/social/me/home/following", maxBodyBytes: 4096 },
  { id: "social.home.market", method: "GET", path: "/api/social/home/market", maxBodyBytes: 0 },
  { id: "social.home.holders", method: "GET", path: "/api/social/home/holders", maxBodyBytes: 0 },
  { id: "social.home.trades", method: "GET", path: "/api/social/home/trades", maxBodyBytes: 0 },
  { id: "social.home.my_trades", method: "GET", path: "/api/social/me/home/trades", maxBodyBytes: 0 },
  // Theses on a coin (`contracts/coin-theses.ts`).
  { id: "social.home.theses", method: "GET", path: "/api/social/home/theses", maxBodyBytes: 0 },
  { id: "social.home.theses.holdings", method: "GET", path: "/api/social/home/theses/holdings", maxBodyBytes: 0 },
  { id: "social.home.theses.eligibility", method: "GET", path: "/api/social/me/home/theses/eligibility", maxBodyBytes: 0 },
  { id: "social.home.theses.create", method: "POST", path: "/api/social/me/home/theses", maxBodyBytes: 4096 },
  { id: "social.home.theses.following", method: "GET", path: "/api/social/me/home/theses", maxBodyBytes: 0 },
  { id: "social.home.theses.delete", method: "DELETE", path: SOCIAL_THESIS_PATH, maxBodyBytes: 0 },
  { id: "social.home.theses.report", method: "POST", path: SOCIAL_THESIS_REPORTS_PATH, maxBodyBytes: 4096 },
  // The page reads its signed-in reader's own summary while it renders, so the header's balance is there before the sign-in service answers.
  { id: "social.portfolio", method: "GET", path: "/api/social/me/portfolio", maxBodyBytes: 0, ssrRead: true },
  { id: "social.portfolio.coins", method: "GET", path: "/api/social/me/portfolio/coins", maxBodyBytes: 0 },
  { id: "social.portfolio.position", method: "GET", path: "/api/social/me/portfolio/position", maxBodyBytes: 0 },
  { id: "social.account.history", method: "GET", path: "/api/social/me/history", maxBodyBytes: 0 },
  { id: "social.portfolio.history", method: "GET", path: "/api/social/me/portfolio/history", maxBodyBytes: 0 },
  { id: "social.pnl", method: "GET", path: "/api/social/me/pnl", maxBodyBytes: 0 },
  { id: "social.portfolio.public", method: "GET", path: SOCIAL_PROFILE_PORTFOLIO_PATH, maxBodyBytes: 0 },
  { id: "social.portfolio.public.history", method: "GET", path: SOCIAL_PROFILE_PORTFOLIO_HISTORY_PATH, maxBodyBytes: 0 },
  { id: "social.pnl.public", method: "GET", path: SOCIAL_PROFILE_PNL_PATH, maxBodyBytes: 0 },
  { id: "social.coin.group-activity", method: "POST", path: SOCIAL_GROUP_ACTIVITY_PATH, maxBodyBytes: SOCIAL_GROUP_ACTIVITY_BODY_BYTES, resourceClass: "bulk" },
  { id: "social.wallet.map", method: "GET", path: SOCIAL_WALLET_MAP_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.wallet.trades", method: "GET", path: SOCIAL_WALLET_TRADES_PATH, maxBodyBytes: 0 },
  { id: "social.wallet.routed-trades", method: "GET", path: SOCIAL_ROUTED_TRADES_PATH, maxBodyBytes: 0 },
  // `/wallet/<address>` reads it while rendering, to open the owning profile before any page shows.
  { id: "social.wallet.page", method: "GET", path: SOCIAL_WALLET_PAGE_PATH, maxBodyBytes: 0, ssrRead: true },
];

export const SOCIAL_HOME_PRIVATE_ROUTES: readonly PrivateRouteContract[] = Object.freeze([
  ...METHODS,
  ...METHODS.filter((route) => route.method === "GET").map((route) => ({ ...route, method: "HEAD" })),
]);
