import { MAYAN_BRIDGE_OUT_PATH, MAYAN_BRIDGE_OUT_SETTLE_PATH } from "../../social/contracts/mayan-bridge-out.ts";
import { PROMOTIONS_PATH, PROMOTION_SETTLE_PATH } from "../../social/contracts/promotions.ts";
import { COIN_NAMES_PATH, COIN_NAME_SETTLE_PATH } from "../../social/contracts/coin-names.ts";
import type { PrivateRouteContract } from "../private-routes.ts";
import type { RoutePath } from "../route-path.ts";

export const SOCIAL_VESTING_ATTEMPT_PATH = "/api/social/me/vesting/attempts/:requestId" satisfies RoutePath;
export const SOCIAL_BRIDGE_WITHDRAWAL_SETTLE_PATH = "/api/social/me/bridge-withdrawals/:withdrawal_id/settle" satisfies RoutePath;

/** Existing personal financial owners; each retains its account/bucket/parser contract. */
const routes: readonly PrivateRouteContract[] = [
  {
    id: "social.vesting.mine",
    method: "GET",
    path: "/api/social/me/vesting",
    maxBodyBytes: 0, resourceClass: "bulk",
    workBudgetMs: 60_000,
  },
  {
    id: "social.vesting.history",
    method: "GET",
    path: "/api/social/me/vesting/history",
    maxBodyBytes: 0,
  },
  {
    id: "social.vesting.attempt.read",
    method: "GET",
    path: SOCIAL_VESTING_ATTEMPT_PATH,
    maxBodyBytes: 0,
  },
  {
    id: "social.vesting.attempt.prepare",
    method: "PUT",
    path: SOCIAL_VESTING_ATTEMPT_PATH,
    maxBodyBytes: 65_536, resourceClass: "provider-heavy",
    workBudgetMs: 120_000,
  },
  {
    id: "social.bridge.withdraw.quote",
    method: "GET",
    path: "/api/social/me/bridge-withdrawals/quote",
    maxBodyBytes: 0,
  },
  {
    id: "social.bridge.withdraw.create",
    method: "POST",
    path: "/api/social/me/bridge-withdrawals",
    maxBodyBytes: 4096, resourceClass: "provider-heavy",
    workBudgetMs: 120_000,
  },
  {
    id: "social.bridge.out.recent",
    method: "GET",
    path: MAYAN_BRIDGE_OUT_PATH,
    maxBodyBytes: 0,
  },
  {
    id: "social.bridge.out.prepare",
    method: "POST",
    path: MAYAN_BRIDGE_OUT_PATH,
    maxBodyBytes: 4096, resourceClass: "provider-heavy",
    workBudgetMs: 45_000,
  },
  {
    id: "social.bridge.out.settle",
    method: "POST",
    path: MAYAN_BRIDGE_OUT_SETTLE_PATH,
    maxBodyBytes: 0,
  },
  {
    id: "social.bridge.withdraw.settle",
    method: "POST",
    path: SOCIAL_BRIDGE_WITHDRAWAL_SETTLE_PATH,
    maxBodyBytes: 0,
  },
  {
    id: "social.promotions.mine",
    method: "GET",
    path: PROMOTIONS_PATH,
    maxBodyBytes: 0,
  },
  {
    id: "social.promotions.buy",
    method: "POST",
    path: PROMOTIONS_PATH,
    // One coin key. Buying reads the coin's facts and dry-runs the payment.
    maxBodyBytes: 1024, resourceClass: "provider-heavy",
    workBudgetMs: 45_000,
  },
  {
    id: "social.promotions.settle",
    method: "POST",
    path: PROMOTION_SETTLE_PATH,
    maxBodyBytes: 0,
  },
  {
    id: "social.coin-names.mine",
    method: "GET",
    path: COIN_NAMES_PATH,
    maxBodyBytes: 0,
  },
  {
    id: "social.coin-names.buy",
    method: "POST",
    path: COIN_NAMES_PATH,
    // A coin key and a name. Buying reads the coin's facts and dry-runs the payment.
    maxBodyBytes: 1024, resourceClass: "provider-heavy",
    workBudgetMs: 45_000,
  },
  {
    id: "social.coin-names.settle",
    method: "POST",
    path: COIN_NAME_SETTLE_PATH,
    maxBodyBytes: 0,
  },
];
export const FINANCIAL_PRIVATE_ROUTES: readonly PrivateRouteContract[] =
  Object.freeze([
    ...routes,
    ...routes
      .filter((route) => route.method === "GET")
      .map((route) => ({ ...route, method: "HEAD" })),
  ]);
