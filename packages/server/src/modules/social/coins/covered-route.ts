import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coveredList, coveredListHeard, coverPictures, COVERED_PICTURES_FULL, COVERED_PICTURES_PATH, type CoveredPicturesResponse } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

const REFRESH_MS = 15_000;
const COVERED_SQL = "SELECT picture FROM social_coin_pictures WHERE covered";

/**
 * This process's one copy of the covered pictures, for the route below and the pictures it draws itself (receipts, Telegram's charts). Only
 * its own loop reads the database, one read at a time, so however many ask, launches keep their connections.
 */
export function createCoveredPictures(database: () => ReadableDatabase) {
  let held: CoveredPicturesResponse | null = null;
  return {
    /** Null until the first good read, and once the last one no longer stands. */
    latest: () => coveredListHeard() ? held : null,
    async refresh(): Promise<void> {
      try {
        const { rows } = await database().read<{ picture: string }>(COVERED_SQL);
        held = coverPictures(coveredList(rows.map((row) => row.picture)));
        if (rows.length >= COVERED_PICTURES_FULL) observeMetric("social.covered_pictures", { outcome: "full", pictures: rows.length });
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
  const heard = pass();
  return {
    /** The first read is over, good or not. */
    heard,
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
