import { z } from "zod";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { KNOWN_BUYS_COINS_MAX, KNOWN_BUYS_PATH } from "@blast/core/modules/social/contracts/known-buys.ts";
import { socialCoinTypeSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import type { PadReader } from "../pads/read.ts";
import type { ReadCache } from "../read-cache.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter } from "../route-kit/validation.ts";
import { readBlocksWith, readFollowedWallets, readSharedKnownBuys, withFollowedBuys, type KnownBuysContext, type SharedKnownBuys } from "./read.ts";

const coinsSchema = z.array(socialCoinTypeSchema).min(1).max(KNOWN_BUYS_COINS_MAX);

/**
 * `GET /api/social/me/home/known-buys` (contract in `contracts/known-buys.ts`). The follows come from the primary, so
 * one just written counts, and so do blocks; the trades from the replica. Readers of the same coins share the public half.
 */
export function createKnownBuysRoute(dependencies: Readonly<{
  kit: SocialRouteKit;
  database: () => ReadableDatabase;
  primary: () => ReadableDatabase;
  pads: PadReader;
  trackedPoolMarket?: KnownBuysContext["trackedPoolMarket"];
  cache?: ReadCache<SharedKnownBuys>;
  now?: () => number;
}>) {
  const { kit, database, primary, pads, trackedPoolMarket, cache, now = Date.now } = dependencies;
  return kit.route(
    { name: `GET ${KNOWN_BUYS_PATH}`, auth: "account", account: "required", bucket: "social_read", cache: "private" },
    async (context) => {
      const coins = socialParameter(coinsSchema, [...new Set(new URL(context.request.url).searchParams.getAll("coin"))], "coin");
      const read = { nowMs: now(), tradesHidden: context.hiddenKinds.includes("trade_buy"), pads, trackedPoolMarket };
      const load = () => readSharedKnownBuys(database(), coins, read);
      const [shared, followed] = await Promise.all([
        cache ? cache.read(JSON.stringify([read.tradesHidden, coins]), load) : load(),
        readFollowedWallets(primary(), context.account!.account_id),
      ]);
      return context.json(await withFollowedBuys(database(), shared, followed, (accounts) => readBlocksWith(primary(), context.account!.account_id, accounts), read));
    },
  );
}
