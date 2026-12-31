import { recordMetric } from "@blast/core/lib/metrics.ts";
import { SemaphoreTimeoutError } from "@blast/server/lib/concurrency.ts";
import { parseCoinRouteKey } from "#web/modules/launchpad-coin/read.ts";
import { keepCoveredPictures } from "#web/lib/covered-pictures.server.ts";
import { keepListedCoins } from "#web/lib/listed-coins.server.ts";
import { loadCoinShareImage } from "#web/modules/launchpad-coin/share-image-cache.ts";

export const runtime = "nodejs";

type Params = Promise<{ coinKey: string }>;
const noStore = { "Cache-Control": "private, no-store" };
// The figures are a snapshot stamped with their time; five minutes matches the process cache.
const SHARED = "public, max-age=300, s-maxage=300, stale-while-revalidate=600";

export async function GET(_request: Request, { params }: { params: Params }): Promise<Response> {
  const coin = parseCoinRouteKey((await params).coinKey);
  if (!coin) return new Response(null, { status: 404, headers: noStore });

  try {
    await Promise.all([keepListedCoins(), keepCoveredPictures()]);
    const card = await loadCoinShareImage(coin);
    if (!card) return new Response(null, { status: 404, headers: noStore });
    return new Response(new Uint8Array(card.bytes), {
      headers: {
        // One picture for every viewer: no viewer data, cookie, header or query reaches it, so the edge may share it.
        "Cache-Control": card.transient || card.drew ? noStore["Cache-Control"] : SHARED,
        "Content-Type": "image/png",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (!(error instanceof SemaphoreTimeoutError)) recordMetric("coin.share_image.failed", { outcome: "unavailable" });
    return new Response(null, { status: 503, headers: { ...noStore, "Retry-After": "5" } });
  }
}
