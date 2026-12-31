import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coveredList, coveredListNow, coverPictures, COVERED_PICTURES_FULL, COVERED_PICTURES_PATH } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

const REFRESH_MS = 15_000;
/** One row, with the time by the one clock every process shares, so an older answer is known as one. */
const COVERED_SQL = "SELECT floor(extract(epoch FROM now()) * 1000)::float8 AS at, ARRAY(SELECT picture FROM social_coin_pictures WHERE covered) AS pictures";

/**
 * This process's one copy of the covered pictures, for the route below and the pictures it draws itself (receipts, Telegram's charts). Only
 * its own loop reads the database, one read at a time, so however many ask, launches keep their connections.
 */
export function createCoveredPictures(database: () => ReadableDatabase) {
  return {
    /** Null until the first good read, and once the last one no longer stands. */
    latest: coveredListNow,
    async refresh(): Promise<void> {
      try {
        const { rows: [read] } = await database().read<{ at: number; pictures: string[] }>(COVERED_SQL);
        const { at, pictures } = read!;
        coverPictures(coveredList(pictures, at));
        if (pictures.length >= COVERED_PICTURES_FULL) observeMetric("social.covered_pictures", { outcome: "full", pictures: pictures.length });
      } catch (error) {
        observeMetric("social.covered_pictures", { outcome: "failed", held: coveredListNow() !== null, error: errorLabel(error) });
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
