import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { uuid } from "../../../../../../packages/core/test/kit.ts";
import { createSocialAlerts } from "../worker/alerts.ts";
import { createSocialWorker } from "../worker/runtime.ts";
import { PictureKeyRefused, PictureUnreadable } from "./moderation.ts";
import { pictureStep } from "./step.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const POOL = { connectionTimeoutMs: 2_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 2, statementTimeoutMs: 5_000 };
const STORE = "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/";
/** What names picture `n`, and its address. */
const id = (n: number) => String(n).padStart(32, "0");
const picture = (n: number, rest = "f") => `${STORE}${id(n)}${rest.repeat(32)}.webp`;

test("each published picture is asked about once, newest first, and a person's answer stays", { skip }, async (t) => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const watcher = createRuntimePool(urlAs(database.url, "blast_watcher"), POOL, "picture-step-test");
  t.after(async () => { await watcher.end(); await admin.end(); await database.drop(); });

  const launch = async (n: number, url: string | null, atMs = 1_790_000_000_000 + n) => {
    const coin = `0x${n}::coin::COIN`;
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type, decimals, icon_url) VALUES ($1, 9, $2)", [coin, url]);
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      VALUES ($1, 'blast_curve', $2, '0x2::sui::SUI', 'live', 900, $3)`, [`blast_curve:0x${n}`, coin, atMs]);
  };
  for (let n = 101; n <= 105; n += 1) await launch(n, picture(n));
  for (const [n, url] of [
    "data:image/png;base64,AAAA", null, "https://pictures.example/a.webp?name=someone", `${STORE}../${id(1)}.webp`,
    picture(1).replace("h4sw", "other"), picture(1).replace("https:", "http:"), `https://pictures.example/?${picture(1)}`,
  ].entries()) await launch(150 + n, url);
  // What follows the file's name changes nothing about the picture, and is not sent on.
  await launch(107, `${picture(105)}?name=/someone#x`);
  // The same bytes under a launch's own name.
  await launch(108, `${STORE}72844328-d7a1-4d01-af2b-1a6ea8aed009/${id(105)}${"e".repeat(32)}.poster.webp`);

  const asked: string[] = [];
  let answer = async (url: string): Promise<boolean> => url.includes(id(105));
  const said: string[] = [];
  let clock = 0;
  const step = (aDay?: number, keptForNew?: number) => pictureStep({ aDay, keptForNew, log: (event) => { said.push(event); }, check: (url) => { asked.push(url); return answer(url); } });
  const open = (aDay?: number, keptForNew?: number) => createSocialWorker({
    pool: watcher, selection: null, holder: uuid(0xa), log: () => {}, now: () => Date.now() + clock,
    steps: [step(aDay, keptForNew)],
    config: { intervalMs: 50, maxBackoffMs: 400, leaseTtlMs: 5_000 },
    alerts: createSocialAlerts({ webhookUrl: null, log: () => {} }),
  });
  let worker = open();
  /** One pass, `later` ms on, and what it asked about. The day never ends on the way. */
  const pass = async (later = 120_000) => {
    asked.length = 0;
    clock += later;
    const report = await worker.runPass();
    return { asked: [...asked].sort(), counts: report.counts };
  };
  /** Without the two a person had seen before the check, which come with the table. */
  const covered = async () => (await admin.query<{ picture: string }>("SELECT picture FROM social_coin_pictures WHERE covered AND picture NOT IN ('f30097331d60b2724794c82b3b8579b4', '2fe90199c40dce585094a7d2dba15d3a') ORDER BY picture")).rows.map((row) => row.picture);

  const first = await pass();
  assert.deepEqual(first.asked.map((url) => url.replace(/^.*0(\d{3})[ef]{32}.*$/, "$1")).sort(), ["102", "103", "104", "105"], "the newest four; two coins with one picture ask once");
  assert.equal(first.counts.pictures_covered, 1, JSON.stringify(first));
  assert.deepEqual((await pass()).asked, [picture(101)], "then the older one, never a picture Blast does not store, or an address with anything added to it");
  assert.deepEqual((await pass()).asked, [], "nothing is asked twice");
  assert.deepEqual(await covered(), [id(105)]);

  /** The wait written for a picture is over. */
  const due = (n: number) => admin.query("UPDATE social_coin_pictures SET retry_at = now() WHERE picture = $1", [id(n)]);

  await t.test("a picture that can't be read is asked about for as long as it has no answer, down to once a day", async () => {
    await launch(109, picture(109));
    answer = async () => { throw new PictureUnreadable("unreadable"); };
    assert.deepEqual((await pass()).asked, [picture(109)]);
    assert.deepEqual((await pass()).asked, [], "it waits its minute");
    for (let tries = 2; tries <= 22; tries += 1) {
      await due(109);
      assert.deepEqual((await pass()).asked, [picture(109)], `try ${tries}`);
    }
    const { rows: [wait] } = await admin.query("SELECT extract(epoch FROM retry_at - now()) / 3600 AS hours FROM social_coin_pictures WHERE picture = $1", [id(109)]);
    assert.ok(wait.hours > 23 && wait.hours <= 24, String(wait.hours));
  });

  await t.test("however often the service was away, it is asked again soon after", async () => {
    answer = async () => { throw new Error("away"); };
    for (let tries = 1; tries <= 9; tries += 1) {
      await due(109);
      assert.deepEqual((await pass(3_600_000 * 2)).asked, [picture(109)], `try ${tries}`);
    }
    const { rows: [seen] } = await admin.query("SELECT attempts, retry_at - now() < interval '11 minutes' AS soon FROM social_coin_pictures WHERE picture = $1", [id(109)]);
    assert.deepEqual(seen, { attempts: 20, soon: true });
    answer = async () => true;
    await due(109);
    await pass(3_600_000 * 2);
    assert.deepEqual(await covered(), [id(105), id(109)]);
    await admin.query("UPDATE social_coin_pictures SET covered = false WHERE picture = $1", [id(109)]);
  });

  await t.test("the longer the service is away, the less it is asked", async () => {
    answer = async () => { throw new Error("away"); };
    for (let n = 121; n <= 149; n += 1) await launch(n, picture(n));
    const passes: number[] = [];
    // An hour of passes, a minute apart.
    for (let minute = 0; minute < 60; minute += 1) passes.push((await pass(60_000)).asked.length);
    assert.equal(passes.filter(Boolean).length, 6, JSON.stringify(passes));
    answer = async () => false;
    await pass(3_600_000);
    assert.equal((await pass(0)).asked.length > 0, true, "an answer ends the wait");
    await admin.query("INSERT INTO social_coin_pictures (picture, covered, checked_at) SELECT lpad(n::text, 32, '0'), false, now() FROM generate_series(121, 149) n ON CONFLICT (picture) DO UPDATE SET covered = false, checked_at = now()");
  });

  await t.test("a failed read or write of the table leaves the worker's pass and its other steps alone", async () => {
    await pass();
    await launch(171, picture(171));
    await admin.query("REVOKE SELECT ON social_coin_pictures FROM blast_watcher");
    clock += 120_000;
    assert.equal((await worker.runPass()).outcome, "ok");
    await admin.query("GRANT SELECT ON social_coin_pictures TO blast_watcher");
    await admin.query("REVOKE INSERT ON social_coin_pictures FROM blast_watcher");
    assert.deepEqual((await pass()).asked, [picture(171)]);
    assert.deepEqual((await pass(0)).asked, [], "an answer that was not saved is not asked for again at once");
    await admin.query("GRANT INSERT ON social_coin_pictures TO blast_watcher");
    assert.deepEqual((await pass(3_600_000)).asked, [picture(171)]);
  });

  await t.test("a person's correction is not asked about or changed again", async () => {
    await admin.query("UPDATE social_coin_pictures SET covered = false WHERE picture = $1", [id(105)]);
    await launch(173, picture(173));
    // A person covers a new picture while the service is still being asked about it.
    answer = async (url) => {
      await admin.query("INSERT INTO social_coin_pictures (picture, covered, checked_at) VALUES ($1, true, now())", [url.slice(STORE.length, STORE.length + 32)]);
      return false;
    };
    assert.deepEqual((await pass()).asked, [picture(173)]);
    assert.deepEqual((await pass()).asked, []);
    assert.deepEqual(await covered(), [id(173)]);
  });

  await t.test("a refused key ends it until the worker starts again", async () => {
    await launch(172, picture(172));
    answer = async () => { throw new PictureKeyRefused("moderation 401"); };
    assert.deepEqual((await pass(3_600_000)).asked, [picture(172)]);
    await due(172);
    assert.deepEqual((await pass(36_000_000)).asked, []);
  });

  await t.test("one day has a ceiling, with room kept for new coins", async () => {
    await worker.release();
    worker = open(10, 4);
    // The first minute of a UTC day.
    clock = Math.ceil((Date.now() + clock) / 86_400_000) * 86_400_000 - Date.now() + 1_000;
    answer = async () => false;
    for (let n = 201; n <= 215; n += 1) await launch(n, picture(n));
    const sent: number[] = [];
    for (let n = 0; n < 3; n += 1) sent.push((await pass(20_000)).asked.length);
    assert.deepEqual(sent, [4, 2, 0]);
    // A worker that starts again has the same day's count.
    await worker.release();
    worker = open(10, 4);
    assert.deepEqual((await pass(1_000)).asked, []);
    for (let n = 301; n <= 306; n += 1) await launch(n, picture(n), Date.now() + clock);
    for (let n = 0; n < 3; n += 1) sent.push((await pass(20_000)).asked.length);
    assert.deepEqual(sent.slice(3), [4, 0, 0]);
    assert.equal(said.filter((event) => event === "social.worker.pictures_day_full").length, 1);
    assert.equal((await pass(86_400_000)).asked.length, 4, "the next day goes on");
    // The places kept for new coins go to pictures nobody asked about yet, not to one that keeps failing.
    await admin.query("UPDATE social_worker_state SET value = jsonb_set(value, '{pictures}', '6') WHERE name = 'check-pictures'");
    await launch(401, picture(401), Date.now() + clock);
    await launch(402, picture(402), Date.now() + clock - 1);
    await admin.query("INSERT INTO social_coin_pictures (picture, attempts, retry_at) VALUES ($1, 3, now())", [id(401)]);
    const kept = (await pass(20_000)).asked;
    assert.ok(kept.includes(picture(402)) && !kept.includes(picture(401)), JSON.stringify(kept));
  });

  await t.test("a place is spent before the service is asked, so a worker that dies halfway never asks for more in a day", async () => {
    const spent = async () => (await admin.query("SELECT value FROM social_worker_state WHERE name = 'check-pictures'")).rows[0]!.value.pictures;
    const during: number[] = [];
    await launch(501, picture(501), Date.now() + clock + 86_400_000);
    answer = async () => { during.push(await spent()); return false; };
    const { asked: sent } = await pass(86_400_000);
    assert.ok(sent.length > 0);
    assert.deepEqual(during, sent.map(() => sent.length), "all of them are written down while the first is asked about");
    assert.equal(await spent(), sent.length, "and counted once");
  });
  await worker.release();
});
