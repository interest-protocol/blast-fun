import { errorLabel } from "@blast/core/lib/metrics.ts";
import type { SocialWorkerStep } from "#workers/modules/social/worker/steps.ts";
import type { WorkerLog } from "#workers/modules/worker-runtime/log.ts";

import { PictureUnreadable, type PictureCheck } from "./moderation.ts";

/** Pictures per pass, asked at once: a pass waits for the slowest, and the worker's other steps wait for the pass. */
const BATCH = 4;
/** With nothing to check, the next look at every coin waits this long. New coins are checked within about 15 seconds. */
const IDLE_MS = 10_000;
/** While the service is away nothing is asked for this long, so the worker's other steps keep their pace. */
const AWAY_MS = 60_000;
/** The service could not read the picture this many times: it stays as it is. */
const MAX_ATTEMPTS = 6;

/** Every coin launched or sold on Blast, newest first: a new coin never waits behind the ones from before this existed. */
const DUE_SQL = `
  SELECT coin.url FROM (
    SELECT m.icon_url AS url, p.created_at_ms FROM chain_read_v1.pools p
    JOIN chain_read_v1.coin_metadata m ON m.coin_type = p.coin_type WHERE p.venue = 'blast_curve'
    UNION ALL
    SELECT sale_icon_url, created_at_ms FROM chain_read_v1.presales
  ) coin LEFT JOIN social_coin_pictures seen ON seen.url = coin.url
  WHERE coin.url ~ '^https://' AND char_length(coin.url) <= 2048
    AND (seen.url IS NULL OR (seen.covered IS NULL AND seen.attempts < ${MAX_ATTEMPTS} AND seen.retry_at <= now()))
  GROUP BY coin.url ORDER BY max(coin.created_at_ms) DESC LIMIT ${BATCH}`;

/** An answer a person gave meanwhile stays. A picture that could not be read waits a minute, then twice as long each time. */
const SAVE_SQL = `
  INSERT INTO social_coin_pictures AS seen (url, covered, checked_at, attempts, retry_at)
  SELECT url, covered, CASE WHEN covered IS NOT NULL THEN now() END, 1, CASE WHEN covered IS NULL THEN now() + interval '1 minute' END
  FROM unnest($1::text[], $2::boolean[]) AS answer (url, covered)
  ON CONFLICT (url) DO UPDATE SET covered = EXCLUDED.covered, checked_at = EXCLUDED.checked_at, attempts = seen.attempts + 1,
    retry_at = CASE WHEN EXCLUDED.covered IS NULL THEN now() + interval '1 minute' * 2 ^ seen.attempts END
  WHERE seen.covered IS NULL`;

/**
 * Finds the coin pictures the website starts blurred (migration 0247). It looks at published coins only, after their
 * launch, so nobody's launch waits for it and no draft leaves Blast. The service being away never fails a pass.
 */
export function pictureStep({ check, log }: Readonly<{ check: PictureCheck; log: WorkerLog }>): SocialWorkerStep {
  let nextLookMs = 0;
  return Object.freeze({
    name: "check-pictures",
    pipeline: null,
    run: async () => ({}),
    async prepare(readSnapshot, _bounds, { now }) {
      if (now() < nextLookMs) return async () => ({});
      const { rows } = await readSnapshot((db) => db.read<{ url: string }>(DUE_SQL));
      if (!rows.length) {
        nextLookMs = now() + IDLE_MS;
        return async () => ({});
      }
      const answers = await Promise.all(rows.map(async ({ url }) => {
        try {
          return { url, covered: await check(url) };
        } catch (error) {
          if (error instanceof PictureUnreadable) return { url, covered: null };
          nextLookMs = now() + AWAY_MS;
          log("social.worker.pictures_away", { error: errorLabel(error) });
          return null;
        }
      }));
      const known = answers.filter((answer) => answer !== null);
      return async (tx) => {
        if (!known.length) return {};
        await tx.write("social_coin_pictures", SAVE_SQL, [known.map(({ url }) => url), known.map(({ covered }) => covered)]);
        return {
          pictures_checked: known.filter(({ covered }) => covered !== null).length,
          pictures_covered: known.filter(({ covered }) => covered).length,
        };
      };
    },
  });
}
