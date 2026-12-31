import { errorLabel } from "@blast/core/lib/metrics.ts";
import { STORED_PICTURE } from "@blast/core/modules/social/coins/coin-media-url.ts";
import { writeStepCursor, type SocialWorkerStep } from "#workers/modules/social/worker/steps.ts";
import type { WorkerLog } from "#workers/modules/worker-runtime/log.ts";

import { PictureDayOver, PictureKeyRefused, PictureUnreadable, type PictureCheck } from "./moderation.ts";

/** Pictures per pass, asked at once: a pass waits for the slowest, and the worker's other steps wait for the pass. */
const BATCH = 4;
/** With nothing to check, the next look at every coin waits this long. New coins are checked within about 15 seconds. */
const IDLE_MS = 10_000;
/** While the service or our table is away, the first wait. Each one after is twice as long, up to about an hour. */
const AWAY_MS = 60_000;
const DAY_MS = 86_400_000;
const dayOf = (now: number) => Math.floor(now / DAY_MS);
/** Pictures asked about in one UTC day, whatever goes wrong: 3,000 requests at the very most, as a moving one takes three. */
const PICTURES_A_DAY = 1_000;
/** Of those, kept for coins launched in the last day, so the ones from before this existed never use up a new one's place. */
const KEPT_FOR_NEW = 200;

/**
 * Every coin launched or sold on Blast with a picture Blast stores, newest first: a new coin never waits behind the ones
 * from before this existed. The name is `storedPictureId`, and what follows a file's name in an address is left out. The
 * pattern is slow (0.1 ms a row), so it comes last, for pictures without an answer only. In the part of the day kept for
 * new coins ($3), only a picture never asked about counts: the ones that keep failing cannot take its place.
 */
const DUE_SQL = `
  SELECT coin.picture, min(coin.url) FILTER (WHERE coin.url ~ $1) AS url FROM (
    SELECT left(split_part(icon.url, '/', -1), 32) AS picture, icon.url, icon.created_at_ms FROM (
      SELECT split_part(split_part(any_icon.url, '?', 1), '#', 1) AS url, any_icon.created_at_ms FROM (
      SELECT m.icon_url AS url, p.created_at_ms FROM chain_read_v1.pools p
      JOIN chain_read_v1.coin_metadata m ON m.coin_type = p.coin_type WHERE p.venue = 'blast_curve'
      UNION ALL
      SELECT sale_icon_url, created_at_ms FROM chain_read_v1.presales
      ) any_icon
    ) icon WHERE icon.url LIKE 'https://%/create-logos/%'
  ) coin LEFT JOIN social_coin_pictures seen ON seen.picture = coin.picture
  WHERE coin.created_at_ms >= $3 AND (seen.picture IS NULL OR ($3 = 0 AND seen.covered IS NULL AND seen.retry_at <= now()))
  GROUP BY coin.picture HAVING min(coin.url) FILTER (WHERE coin.url ~ $1) IS NOT NULL ORDER BY max(coin.created_at_ms) DESC LIMIT $2`;

/**
 * An answer a person gave meanwhile stays. A picture without one is asked about until it has one. One that could not be
 * read waits a minute, then four times as long each time, up to a day. While the service is away none of them has been
 * tried, so they only let the others go first.
 */
const SAVE_SQL = `
  INSERT INTO social_coin_pictures AS seen (picture, covered, checked_at, attempts, retry_at)
  SELECT picture, covered, CASE WHEN covered IS NOT NULL THEN now() END, CASE WHEN away THEN 0 ELSE 1 END,
    CASE WHEN covered IS NULL THEN now() + CASE WHEN away THEN interval '10 minutes' ELSE interval '1 minute' END END
  FROM unnest($1::text[], $2::boolean[], $3::boolean[]) AS answer (picture, covered, away)
  ON CONFLICT (picture) DO UPDATE SET covered = EXCLUDED.covered, checked_at = EXCLUDED.checked_at, attempts = least(seen.attempts + EXCLUDED.attempts, 20),
    retry_at = CASE WHEN EXCLUDED.covered IS NOT NULL THEN NULL WHEN EXCLUDED.attempts = 0 THEN EXCLUDED.retry_at
      ELSE now() + least(interval '1 minute' * 4 ^ least(seen.attempts, 6), interval '1 day') END
  WHERE seen.covered IS NULL`;

/** What was asked about today, saved before the service is asked: a worker that stops halfway has spent its places, never more. */
const NAME = "check-pictures";
const ASKED_SQL = "SELECT value FROM social_worker_state WHERE name = $1";
type Asked = Readonly<{ day: number; pictures: number }>;

type Due = Readonly<{ picture: string; url: string }>;
type Answer = Readonly<{ picture: string; covered: boolean | null; error?: unknown }>;

/**
 * Finds the coin pictures the website starts blurred (migration 0247). It looks at published coins only, after their
 * launch, so nobody's launch waits for it and no draft leaves Blast. The service being away never fails a pass.
 */
export function pictureStep({ check, log, aDay = PICTURES_A_DAY, keptForNew = KEPT_FOR_NEW }: Readonly<{ check: PictureCheck; log: WorkerLog; aDay?: number; keptForNew?: number }>): SocialWorkerStep {
  let nextLookMs = 0;
  let failures = 0;
  let asked: Asked = { day: -1, pictures: 0 };
  const nothing = async () => ({});

  const wait = (now: number) => {
    nextLookMs = now + AWAY_MS * 2 ** Math.min(failures, 6);
    failures += 1;
  };

  /** How many may still be asked about today, of coins launched since when. */
  function roomToday(now: number, saved: Asked | undefined): Readonly<{ room: number; sinceMs: number }> {
    const day = dayOf(now);
    asked = { day, pictures: saved?.day === day ? saved.pictures : 0 };
    const old = Math.min(BATCH, aDay - keptForNew - asked.pictures);
    if (old > 0) return { room: old, sinceMs: 0 };
    const room = Math.min(BATCH, aDay - asked.pictures);
    if (room <= 0) {
      nextLookMs = (day + 1) * DAY_MS;
      log("social.worker.pictures_day_full", { pictures: asked.pictures });
    }
    return { room, sinceMs: now - DAY_MS };
  }

  /** Nothing for a picture whose day ended before it was sent: nobody was asked, so the next look takes it again. */
  async function ask({ picture, url }: Due, mayAsk: () => boolean): Promise<readonly Answer[]> {
    try {
      return [{ picture, covered: await check(url, mayAsk) }];
    } catch (error) {
      if (error instanceof PictureDayOver) return [];
      return [{ picture, covered: null, ...(!(error instanceof PictureUnreadable) && { error }) }];
    }
  }

  return Object.freeze({
    name: NAME,
    pipeline: null,
    run: async () => ({}),
    async prepare(readSnapshot, _bounds, { now }) {
      if (now() < nextLookMs) return nothing;
      let due: readonly Due[] | null;
      try {
        due = await readSnapshot(async (db) => {
          const { rows: [saved] } = await db.read<{ value: Asked }>(ASKED_SQL, [NAME]);
          const { room, sinceMs } = roomToday(now(), saved?.value);
          if (room <= 0) return null;
          const { rows } = await db.read<Due>(DUE_SQL, [STORED_PICTURE, room, sinceMs]);
          if (rows.length) await writeStepCursor(db, NAME, { ...asked, pictures: asked.pictures + rows.length });
          return rows;
        });
      } catch (error) {
        // Every other step goes on. A worker that lost its lease hears of it at its next one.
        wait(now());
        log("social.worker.pictures_away", { error: errorLabel(error) });
        return nothing;
      }
      if (!due) return nothing;
      if (!due.length) {
        nextLookMs = now() + IDLE_MS;
        return nothing;
      }
      // Their places are of one day. Once it has ended, while they were saved or a loop was read, the next look takes new ones.
      const { day } = asked;
      const answers = (await Promise.all(due.map((one) => ask(one, () => dayOf(now()) === day)))).flat();
      if (!answers.length) return nothing;
      const away = answers.find(({ error }) => error)?.error;
      // Until these are saved too, so a failed write does not send the same ones again at once.
      wait(now());
      if (away) log("social.worker.pictures_away", { error: errorLabel(away) });
      if (away instanceof PictureKeyRefused) nextLookMs = Infinity;
      return async (tx) => {
        await tx.write("social_coin_pictures", SAVE_SQL, [answers.map(({ picture }) => picture), answers.map(({ covered }) => covered), answers.map(({ error }) => error !== undefined)]);
        if (!away) nextLookMs = failures = 0;
        return {
          pictures_checked: answers.filter(({ covered }) => covered !== null).length,
          pictures_covered: answers.filter(({ covered }) => covered).length,
        };
      };
    },
  });
}
