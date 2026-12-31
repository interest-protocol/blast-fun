import { coveredPicturesRoute, listedCoinsRoute, socialCoinsRoutes } from "../modules/social/coins/runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

export const SOCIAL_COINS_HANDLERS = {
  "social.me.wallet": (request, { client }) => socialCoinsRoutes().wallet(request, client),
  "social.me.transfers": (request, { client }) => socialCoinsRoutes().transfer(request, client),
  "social.coins.listed": (request, { client }) => listedCoinsRoute()(request, client),
  "social.coins.covered": (request, { client }) => coveredPicturesRoute()(request, client),
} satisfies PrivateHandlers;
