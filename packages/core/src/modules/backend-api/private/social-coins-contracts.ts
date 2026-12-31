import type { PrivateRouteContract } from "../private-routes.ts";
import type { RoutePath } from "../route-path.ts";
import { LISTED_COINS_PATH } from "../../social/coins/coin-catalog.ts";
import { COVERED_PICTURES_PATH } from "../../social/coins/covered-pictures.ts";

export const SOCIAL_TRANSFER_PATH = "/api/social/me/transfers/:id" satisfies RoutePath;

export const SOCIAL_COINS_PRIVATE_ROUTES: readonly PrivateRouteContract[] = Object.freeze([
  { id: "social.me.wallet", method: "GET", path: "/api/social/me/wallet", maxBodyBytes: 0, resourceClass: "provider-heavy", workBudgetMs: 60_000 },
  { id: "social.me.wallet", method: "HEAD", path: "/api/social/me/wallet", maxBodyBytes: 0, resourceClass: "provider-heavy", workBudgetMs: 60_000 },
  { id: "social.me.transfers", method: "PUT", path: SOCIAL_TRANSFER_PATH, maxBodyBytes: 192 * 1024, resourceClass: "provider-heavy", workBudgetMs: 60_000 },
  // The website's servers read the coin list and hand it on inside the page; no browser asks for it.
  { id: "social.coins.listed", method: "GET", path: LISTED_COINS_PATH, maxBodyBytes: 0, ssrRead: true, ssrOnly: true },
  // The website's servers put it in the page, and open pages ask again through the CDN.
  { id: "social.coins.covered", method: "GET", path: COVERED_PICTURES_PATH, maxBodyBytes: 0, ssrRead: true },
]);
