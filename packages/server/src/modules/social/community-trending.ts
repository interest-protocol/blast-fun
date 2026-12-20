import { z } from "zod";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { socialParameter, socialSingle } from "./route-kit/validation.ts";

/** Opt in per request so older clients and other discovery surfaces keep their full catalog. */
export function communityOnly(params: URLSearchParams): boolean {
  const raw = socialSingle(params, "community_only");
  return socialParameter(z.enum(["1", "0"]).nullable(), raw, "community_only") === "1";
}

/** Keep launches, legacy markets and community coins. Ticker collisions do not establish identity. */
export function isCommunityMarket(coinType: string): boolean {
  const coin = coreCoin(coinType);
  return !coin || coin.category === "Community" || coin.category === "Legacy"
    || ("verifiedCommunity" in coin && coin.verifiedCommunity === true);
}
