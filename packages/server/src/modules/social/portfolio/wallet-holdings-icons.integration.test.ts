import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import type { SocialPnl } from "@blast/core/modules/social/contracts/pnl.ts";
import { traderHoldingsOf, traderPortfolioOf } from "../home/traders.ts";
import { readWalletHoldings, readWalletHoldingsBatch } from "./wallet-holdings.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

// Coin icons can be whole base64 images (up to 65 KB in production). The
// leaderboard reads every coin each ranked trader holds and keeps only Blast
// coins, so its batch read must not ship the icons it throws away. The profile
// page reads the same SQL for one wallet and shows every coin's icon.
test("the leaderboard batch drops only discarded icons; the profile keeps every icon", { skip: !databaseUrl }, async () => {
  const { url } = await freshTestDatabase();
  const pool = new Pool({ connectionString: url, max: 1 });
  const db = autocommitReader(pool, "social", { prepare: true });
  const now = 1_800_000_000_000;
  const owner = `0x${"ab".repeat(32)}`;
  const icon = (name: string) => `data:image/png;base64,${Buffer.from(name.repeat(50)).toString("base64")}`;
  const other = "0xab::other::MEME";
  const curve = "0xab::launched::CURVE";
  const sold = "0xab::launched::SALE";
  const launchId = `0x${"cd".repeat(32)}`;
  try {
    await pool.query("INSERT INTO blast_infra_fixture.wallet_sync(owner,timestamp_ms) VALUES ($1,$2)", [owner, now]);
    for (const coin of [other, curve, sold]) {
      await pool.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,'5000000000',80001)", [coin, owner]);
      await pool.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,symbol,decimals,icon_url) VALUES ($1,$2,9,$3)", [coin, coin.split("::").at(-1), icon(coin)]);
    }
    await pool.query("INSERT INTO coins (coin_type, decimals, launcher, pool_key, created_checkpoint, created_at_ms) VALUES ($1, 9, '0xc0ffee', $2, 900, 1790000000000)", [curve, `blast_curve:${launchId}`]);
    await pool.query("INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms) VALUES ($1, 'blast_curve', $2, '0x2::sui::SUI', 'bonding', 900, 1790000000000)", [`blast_curve:${launchId}`, curve]);
    await pool.query(`INSERT INTO blast_infra_fixture.presales
      (presale_id,sale_token,quote_type,sale_symbol,sale_name,sale_icon_url,sale_decimals,quote_symbol,quote_decimals,lifecycle,start_ms,end_ms,raise_target,min_commitment,total_commitments,participants,venue,pool_id,updated_checkpoint)
      VALUES ('sold-sale',$1,'0x2::sui::SUI','SALE','Sale',$2,9,'SUI',9,'migrated',0,1,1,1,1,1,'bluefin','pool',1)`, [sold, icon("sale")]);

    // Profile page: one wallet, every coin keeps its icon, Blast or not.
    const profile = await readWalletHoldings(db, [owner]);
    assert.deepEqual(
      profile.holdings.map(row => [row.coin_type, row.icon_url]).sort(),
      [[curve, icon(curve)], [other, icon(other)], [sold, icon(sold)]].sort(),
    );

    const summary = await readWalletHoldings(db, [owner], "summary");
    assert.deepEqual(summary.sync, profile.sync);
    assert.equal(summary.holdings.length, profile.holdings.length);
    for (const holding of summary.holdings) {
      assert.equal(holding.icon_url, null);
      assert.equal(holding.name, null);
      const full = profile.holdings.find(row => row.coin_type === holding.coin_type)!;
      for (const key of ["balance", "decimals", "presale_id", "price", "priceUnavailable"] as const) {
        assert.deepEqual(holding[key], full[key]);
      }
    }

    // Leaderboard: the coin it discards loses its icon; the Blast coins keep theirs.
    const batch = (await readWalletHoldingsBatch(db, new Map([["account", [owner]]]))).get("account")!;
    assert.deepEqual(
      batch.holdings.map(row => [row.coin_type, row.icon_url]).sort(),
      [[curve, icon(curve)], [other, null], [sold, icon(sold)]].sort(),
    );

    // What traders see on the leaderboard is identical either way.
    const pnl = { assets: [], totals: { total_usd: "0" } } as unknown as SocialPnl;
    const shown = traderHoldingsOf(batch, pnl, now);
    assert.deepEqual(shown?.map(row => row.coin_type).sort(), [curve, sold].sort());
    assert.deepEqual(shown, traderHoldingsOf(profile, pnl, now));
    assert.deepEqual(traderPortfolioOf(batch, pnl, now), traderPortfolioOf(profile, pnl, now));
  } finally {
    await pool.end();
  }
});
