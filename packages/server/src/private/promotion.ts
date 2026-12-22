import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { PROMOTION_READ_PATH, promotionCoinKeySchema, type PromotionRead } from "@blast/core/modules/social/contracts/promotions.ts";
import { promotedSpotsRead, promotionsFor } from "@blast/server/config/runtime-config.ts";
import { promotionOfferOf, readLivePromotions, readPromotionOffer } from "@blast/server/modules/social/promotions/orders.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { SOCIAL_PUBLIC_CACHE_CONTROL } from "@blast/server/modules/social/route-kit/route.ts";
import type { PrivateHandlers } from "./handler.ts";

/** One read of every live promotion serves every coin page, so the database sees one per window for the whole fleet. */
const SPOTS_SHARE_MS = 10_000;

async function loadSpots() {
  const reader = autocommitReader(databaseFor("social"), "launchpad-promoted", { label: "launchpad.promotions" });
  const now = new Date();
  const [live, spots] = await Promise.all([readLivePromotions(reader, now), readPromotionOffer(reader, now)]);
  return { live, spots };
}

/** The price list open to everyone, or null (this process may also be unable to read its settings). */
function openSettings() {
  try {
    return promotionsFor(null);
  } catch {
    return null;
  }
}

/** The handler's read. Tests replace the shared cache or the database, never the lifetime between them. */
export async function sharedPromotion(coinKey: string, share?: ReturnType<typeof publicReadCache>, load = loadSpots): Promise<PromotionRead> {
  if (!promotedSpotsRead()) return { ends_at_ms: null, offer: null };
  const { live, spots } = await (share ?? publicReadCache("market"))("promotions:v1", load, SPOTS_SHARE_MS);
  const settings = openSettings();
  return {
    ends_at_ms: live.find((promotion) => promotion.coinKey === coinKey)?.endsAtMs ?? null,
    offer: settings && promotionOfferOf(settings, spots),
  };
}

/** Public (`PROMOTION_READ_PATH`): it never reads the caller, so a 200 is shared at the edge like any public social read. */
export function promotionReadHandler(read: (coinKey: string) => Promise<PromotionRead> = (coinKey) => sharedPromotion(coinKey)) {
  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "private, no-store" };
    const key = promotionCoinKeySchema.safeParse(coinKeyOf(request));
    if (!key.success) return Response.json({ error: { code: "invalid_coin" } }, { status: 400, headers });
    try {
      return Response.json(await read(key.data), { headers: { "Cache-Control": SOCIAL_PUBLIC_CACHE_CONTROL } });
    } catch {
      return Response.json({ error: { code: "promotion_unavailable" } }, { status: 503, headers });
    }
  };
}

function coinKeyOf(request: Request): string | null {
  try {
    return decodeURIComponent(routeSegments(PROMOTION_READ_PATH, new URL(request.url).pathname)?.key ?? "");
  } catch {
    return null;
  }
}

export const PROMOTION_HANDLERS = {
  "launchpad.promotion.read": promotionReadHandler(),
} satisfies PrivateHandlers;
