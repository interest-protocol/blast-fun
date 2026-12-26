import assert from "node:assert/strict";
import test from "node:test";
import { adminPool, freshDatabase, watcherPool, DEPLOYMENT } from "../../../test/fixtures/modules/coin-registration/testing.ts";
import { useFixtureClock } from "../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { coinValueMist, readPrices, SUI_TYPE } from "./value.ts";
import { parseFeeClaimIntents } from "./job.ts";
const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
test("launch fee job refuses a durable vault claim from the removed stack", () => {
  assert.throws(() => parseFeeClaimIntents({ records: [{ kind: "vault", vaultId: "0x1" }] }));
});
test("launch fee cadence has no vault collection ownership", { skip: !url }, async () => {
  const database = await freshDatabase();
  const admin = adminPool(database.url);
  try {
    const result = await admin.query("SELECT count(*)::int AS count FROM mission_control_fee_claims WHERE network=$1", [DEPLOYMENT.network]);
    assert.equal(result.rows[0].count, 0);
  } finally { await admin.end(); await database.drop(); }
});

test("fee valuation rejects display-only conversions and a frozen tip without losing native SUI", { skip: !url }, async () => {
  const database = await freshDatabase();
  const admin = adminPool(database.url);
  const watcher = watcherPool(database.url);
  const quote = "0x" + "1".repeat(64) + "::quote::QUOTE";
  const coins = [SUI_TYPE, quote];
  const now = 1_800_000_000_000;
  try {
    await useFixtureClock(admin, now);
    await admin.query("UPDATE watermarks SET timestamp_ms_hi_inclusive = $1 WHERE pipeline IN ('market','presale')", [now - 30_000]);
    await admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type = ANY($1)", [coins]);
    await admin.query("DELETE FROM blast_infra_fixture.coin_metadata WHERE coin_type = ANY($1)", [coins]);
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type, decimals) VALUES ($1,9), ($2,6)", coins);
    await admin.query("INSERT INTO blast_infra_fixture.prices VALUES ($1,2,$3,'pyth'), ($2,1,$3,'pool')", [...coins, now]);
    const conversion = async () => coinValueMist(1_000_000n, quote, await readPrices(watcher, coins));
    assert.equal(await conversion(), 500_000_000n, "legacy pool mark and SUI remain eligible at 30 s");

    await admin.query(`
      ALTER TABLE blast_infra_fixture.prices ADD COLUMN display_fallback boolean;
      CREATE OR REPLACE VIEW chain_read_v1.prices AS
        SELECT coin_type, usd_price, as_of_ms, source, coin_type AS quote_coin_type,
          as_of_ms + 120000 AS fresh_until_ms, display_fallback
        FROM blast_infra_fixture.prices`);
    assert.equal(await conversion(), 0n, "unknown provenance on the new view cannot increase a claim");
    await admin.query("UPDATE blast_infra_fixture.prices SET display_fallback = false WHERE coin_type = $1", [quote]);
    assert.equal(await conversion(), 0n, "a null SUI flag cannot qualify another coin");
    await admin.query("UPDATE blast_infra_fixture.prices SET display_fallback = false");
    assert.equal(await conversion(), 500_000_000n, "ordinary pool plus direct oracle");
    await admin.query("UPDATE blast_infra_fixture.prices SET display_fallback = true WHERE coin_type = $1", [quote]);
    assert.equal(await conversion(), 0n, "a downstream pool using a fallback is display only");
    await admin.query("UPDATE blast_infra_fixture.prices SET display_fallback = (coin_type = $1)", [SUI_TYPE]);
    assert.equal(await conversion(), 0n, "a fallback denominator cannot qualify another coin");
    await admin.query("UPDATE blast_infra_fixture.prices SET display_fallback = false");
    await admin.query("UPDATE fixture_clock SET now_ms = now_ms + 1");
    const frozen = await readPrices(watcher, coins);
    assert.equal(frozen.size, 0);
    assert.equal(coinValueMist(17n, SUI_TYPE, frozen) + coinValueMist(1_000_000n, quote, frozen), 17n);
    await admin.query("UPDATE watermarks SET reader_lo = checkpoint_hi_inclusive + 1 WHERE pipeline = 'market'");
    assert.equal((await readPrices(watcher, coins)).size, 0, "an absent watermark is not a fresh one");
  } finally {
    await Promise.all([watcher.end(), admin.end()]);
    await database.drop();
  }
});
