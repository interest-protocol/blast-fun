import { errorLabel } from "@blast/core/lib/metrics.ts";
import { STORED_PICTURE } from "@blast/core/modules/social/coins/coin-media-url.ts";
import type { SocialWorkerStep } from "#workers/modules/social/worker/steps.ts";
import type { WorkerLog } from "#workers/modules/worker-runtime/log.ts";

import { PictureKeyRefused, PictureUnreadable, type PictureCheck } from "./moderation.ts";

/** Pictures per pass, asked at once: a pass waits for the slowest, and the worker's other steps wait for the pass. */
const BATCH = 4;
/** With nothing to check, the next look at every coin waits this long. New coins are checked within about 15 seconds. */
const IDLE_MS = 10_000;
/** While the service or our table is away, the first wait. Each one after is twice as long, up to about an hour. */
const AWAY_MS = 60_000;
const DAY_MS = 86_400_000;
/** Pictures asked about in one UTC day, whatever goes wrong: 3,000 requests at the very most, as a moving one takes three. */
const PICTURES_A_DAY = 1_000;
/** Asked this many times without an answer, over almost six hours: it stays as it is. */
const MAX_ATTEMPTS = 6;

/**
 * Every coin launched or sold on Blast with a picture Blast stores, newest first: a new coin never waits behind the ones
 * from before this existed. The name is `storedPictureId`. The pattern is slow (0.1 ms a row), so it comes last, for
 * pictures without an answer only.
 */
const DUE_SQL = `
  SELECT coin.picture, min(coin.url) FILTER (WHERE coin.url ~ $1) AS url FROM (
    SELECT left(split_part(icon.url, '/', -1), 32) AS picture, icon.url, icon.created_at_ms FROM (
      SELECT m.icon_url AS url, p.created_at_ms FROM chain_read_v1.pools p
      JOIN chain_read_v1.coin_metadata m ON m.coin_type = p.coin_type WHERE p.venue = 'blast_curve'
      UNION ALL
      SELECT sale_icon_url, created_at_ms FROM chain_read_v1.presales
    ) icon WHERE icon.url LIKE 'https://%/create-logos/%'
  ) coin LEFT JOIN social_coin_pictures seen ON seen.picture = coin.picture
  WHERE seen.picture IS NULL OR (seen.covered IS NULL AND seen.attempts < ${MAX_ATTEMPTS} AND seen.retry_at <= now())
  GROUP BY coin.picture HAVING min(coin.url) FILTER (WHERE coin.url ~ $1) IS NOT NULL ORDER BY max(coin.created_at_ms) DESC LIMIT $2`;

/** An answer a person gave meanwhile stays. A picture without one waits a minute, then four times as long each time. */
const SAVE_SQL = `
  INSERT INTO social_coin_pictures AS seen (picture, covered, checked_at, attempts, retry_at)
  SELECT picture, covered, CASE WHEN covered IS NOT NULL THEN now() END, 1, CASE WHEN covered IS NULL THEN now() + interval '1 minute' END
  FROM unnest($1::text[], $2::boolean[]) AS answer (picture, covered)
  ON CONFLICT (picture) DO UPDATE SET covered = EXCLUDED.covered, checked_at = EXCLUDED.checked_at, attempts = seen.attempts + 1,
    retry_at = CASE WHEN EXCLUDED.covered IS NULL THEN now() + interval '1 minute' * 4 ^ seen.attempts END
  WHERE seen.covered IS NULL`;

type Due = Readonly<{ picture: string; url: string }>;
type Answer = Readonly<{ picture: string; covered: boolean | null; error?: unknown }>;

/**
 * Finds the coin pictures the website starts blurred (migration 0247). It looks at published coins only, after their
 * launch, so nobody's launch waits for it and no draft leaves Blast. The service being away never fails a pass.
 */
export function pictureStep({ check, log, aDay = PICTURES_A_DAY }: Readonly<{ check: PictureCheck; log: WorkerLog; aDay?: number }>): SocialWorkerStep {
  let nextLookMs = 0;
  let failures = 0;
  let asked = { day: -1, pictures: 0 };
  const nothing = async () => ({});

  const wait = (now: number) => {
    nextLookMs = now + AWAY_MS * 2 ** Math.min(failures, 6);
    failures += 1;
  };

  /** How many may still be asked about today. */
  function roomToday(now: number): number {
    const day = Math.floor(now / DAY_MS);
    if (asked.day !== day) asked = { day, pictures: 0 };
    const room = Math.min(BATCH, aDay - asked.pictures);
    if (room <= 0) {
      nextLookMs = (day + 1) * DAY_MS;
      log("social.worker.pictures_day_full", { pictures: asked.pictures });
    }
    return room;
  }

  async function ask({ picture, url }: Due): Promise<Answer> {
    try {
      return { picture, covered: await check(url) };
    } catch (error) {
      return { picture, covered: null, ...(!(error instanceof PictureUnreadable) && { error }) };
    }
  }

  return Object.freeze({
    name: "check-pictures",
    pipeline: null,
    run: async () => ({}),
    async prepare(readSnapshot, _bounds, { now }) {
      if (now() < nextLookMs) return nothing;
      const room = roomToday(now());
      if (room <= 0) return nothing;
      let due: readonly Due[];
      try {
        ({ rows: due } = await readSnapshot((db) => db.read<Due>(DUE_SQL, [STORED_PICTURE, room])));
      } catch (error) {
        // Every other step goes on. A worker that lost its lease hears of it at its next one.
        wait(now());
        log("social.worker.pictures_away", { error: errorLabel(error) });
        return nothing;
      }
      if (!due.length) {
        nextLookMs = now() + IDLE_MS;
        return nothing;
      }
      asked.pictures += due.length;
      const answers = await Promise.all(due.map(ask));
      const away = answers.find(({ error }) => error)?.error;
      // Until these are saved too, so a failed write does not send the same ones again at once.
      wait(now());
      if (away) log("social.worker.pictures_away", { error: errorLabel(away) });
      if (away instanceof PictureKeyRefused) nextLookMs = Infinity;
      return async (tx) => {
        await tx.write("social_coin_pictures", SAVE_SQL, [answers.map(({ picture }) => picture), answers.map(({ covered }) => covered)]);
        if (!away) nextLookMs = failures = 0;
        return {
          pictures_checked: answers.filter(({ covered }) => covered !== null).length,
          pictures_covered: answers.filter(({ covered }) => covered).length,
        };
      };
    },
  });
}
