import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coverPictures, COVERED_PICTURES_MAX, COVERED_PICTURES_PATH, type CoveredPicturesResponse } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

const REFRESH_MS = 15_000;
const COVERED_SQL = `SELECT picture FROM social_coin_pictures WHERE covered ORDER BY checked_at DESC LIMIT ${COVERED_PICTURES_MAX}`;

/**
 * This process's one copy of the covered pictures, for the route below and the pictures it draws itself (receipts). Only
 * its own loop reads the database, one read at a time, so however many ask, launches keep their connections.
 */
export function createCoveredPictures(database: () => ReadableDatabase) {
  let held: CoveredPicturesResponse | null = null;
  return {
    /** Null until the first good read. */
    latest: () => held,
    async refresh(): Promise<void> {
      try {
        const { rows } = await database().read<{ picture: string }>(COVERED_SQL);
        held = coverPictures({ pictures: rows.map((row) => row.picture) });
        // The oldest ones show again from here on: the list then needs another way to the page.
        if (rows.length === COVERED_PICTURES_MAX) observeMetric("social.covered_pictures", { outcome: "full" });
      } catch (error) {
        observeMetric("social.covered_pictures", { outcome: "failed", held: held !== null, error: errorLabel(error) });
      }
    },
  };
}

export type CoveredPictures = ReturnType<typeof createCoveredPictures>;

/** Keeps the copy fresh for the life of a process. */
export function startCoveredPictures(pictures: Pick<CoveredPictures, "refresh">) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const pass = async () => {
    await pictures.refresh();
    if (!stopped) timer = setTimeout(() => void pass(), REFRESH_MS);
  };
  void pass();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/** `GET /api/social/coins/covered`, from memory. */
export function createCoveredPicturesRoute(kit: SocialRouteKit, pictures: Pick<CoveredPictures, "latest">) {
  return kit.route({ name: `GET ${COVERED_PICTURES_PATH}`, auth: "none", cache: "public" }, async (ctx) => {
    const held = pictures.latest();
    if (!held) throw new SocialRouteError("service_unavailable");
    return ctx.json(held);
  });
}
