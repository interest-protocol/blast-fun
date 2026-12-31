import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coverPictures, COVERED_PICTURES_PATH, type CoveredPicturesResponse } from "@blast/core/modules/social/coins/covered-pictures.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

/** The newest ones, 80 kB at the very most: every page carries this list. */
const COVERED_SQL = "SELECT url FROM social_coin_pictures WHERE covered ORDER BY checked_at DESC LIMIT 500";

/** `GET /api/social/coins/covered`. This process learns the list too, for the pictures it draws (receipts). */
export function createCoveredPicturesRoute({ kit, database }: Readonly<{ kit: SocialRouteKit; database: () => ReadableDatabase }>) {
  return kit.route({ name: `GET ${COVERED_PICTURES_PATH}`, auth: "none", bucket: "social_read", cache: "public" }, async (ctx) => {
    const { rows } = await database().read<{ url: string }>(COVERED_SQL);
    const answer: CoveredPicturesResponse = { pictures: rows.map((row) => row.url) };
    coverPictures(answer);
    return ctx.json(answer);
  });
}
