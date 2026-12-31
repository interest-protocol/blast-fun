import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { uuid } from "../../../../../../packages/core/test/kit.ts";
import { createSocialAlerts } from "../worker/alerts.ts";
import { createSocialWorker } from "../worker/runtime.ts";
import { PictureUnreadable } from "./moderation.ts";
import { pictureStep } from "./step.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const POOL = { connectionTimeoutMs: 2_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 2, statementTimeoutMs: 5_000 };
const picture = (n: number) => `https://pictures.example/${n}.webp`;

test("each published picture is asked about once, newest first, and a person's answer stays", { skip }, async (t) => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const watcher = createRuntimePool(urlAs(database.url, "blast_watcher"), POOL, "picture-step-test");
  t.after(async () => { await watcher.end(); await admin.end(); await database.drop(); });

  const launch = async (n: number, url: string | null) => {
    const coin = `0x${n}::coin::COIN`;
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type, decimals, icon_url) VALUES ($1, 9, $2)", [coin, url]);
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      VALUES ($1, 'blast_curve', $2, '0x2::sui::SUI', 'live', 900, $3)`, [`blast_curve:0x${n}`, coin, 1_790_000_000_000 + n]);
  };
  for (let n = 101; n <= 105; n += 1) await launch(n, picture(n));
  await launch(106, "data:image/png;base64,AAAA");
  await launch(107, null);
  await launch(108, picture(105));

  const asked: string[] = [];
  let answer = async (url: string): Promise<boolean> => url === picture(105);
  let clock = 0;
  const worker = createSocialWorker({
    pool: watcher, selection: null, holder: uuid(0xa), log: () => {}, now: () => Date.now() + clock,
    steps: [pictureStep({ log: () => {}, check: (url) => { asked.push(url); return answer(url); } })],
    config: { intervalMs: 50, maxBackoffMs: 400, leaseTtlMs: 5_000 },
    alerts: createSocialAlerts({ webhookUrl: null, log: () => {} }),
  });
  /** One pass with the clock past every wait, and what it asked about. */
  const pass = async () => {
    asked.length = 0;
    clock += 120_000;
    const report = await worker.runPass();
    return { asked: [...asked].sort(), counts: report.counts };
  };
  const covered = async () => (await admin.query<{ url: string }>("SELECT url FROM social_coin_pictures WHERE covered ORDER BY url")).rows.map((row) => row.url);

  const first = await pass();
  assert.deepEqual(first.asked, [102, 103, 104, 105].map(picture), "the newest four; two coins with one picture ask once");
  assert.equal(first.counts.pictures_covered, 1, JSON.stringify(first));
  assert.deepEqual((await pass()).asked, [picture(101)], "then the older one, never a coin with no address to send");
  assert.deepEqual((await pass()).asked, [], "nothing is asked twice");
  assert.deepEqual(await covered(), [picture(105)]);

  await t.test("the service being away saves nothing, and the picture is asked about again", async () => {
    await launch(109, picture(109));
    answer = async () => { throw new Error("away"); };
    await pass();
    assert.deepEqual((await admin.query("SELECT 1 FROM social_coin_pictures WHERE url = $1", [picture(109)])).rows, []);
    answer = async () => { throw new PictureUnreadable("unreadable"); };
    assert.deepEqual((await pass()).asked, [picture(109)]);
    assert.deepEqual((await pass()).asked, [], "an unreadable one waits its minute");
    for (let tries = 2; tries <= 6; tries += 1) {
      await admin.query("UPDATE social_coin_pictures SET retry_at = now() WHERE url = $1", [picture(109)]);
      assert.deepEqual((await pass()).asked, [picture(109)], `try ${tries}`);
    }
    await admin.query("UPDATE social_coin_pictures SET retry_at = now() WHERE url = $1", [picture(109)]);
    assert.deepEqual((await pass()).asked, [], "six tries are enough");
  });

  await t.test("a person's correction is not asked about or changed again", async () => {
    await admin.query("UPDATE social_coin_pictures SET covered = false WHERE url = $1", [picture(105)]);
    await launch(110, picture(110));
    // A person covers a new picture while the service is still being asked about it.
    answer = async (url) => {
      await admin.query("INSERT INTO social_coin_pictures (url, covered, checked_at) VALUES ($1, true, now())", [url]);
      return false;
    };
    assert.deepEqual((await pass()).asked, [picture(110)]);
    assert.deepEqual((await pass()).asked, []);
    assert.deepEqual(await covered(), [picture(110)]);
  });
  await worker.release();
});
