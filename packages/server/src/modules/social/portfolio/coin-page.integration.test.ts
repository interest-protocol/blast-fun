import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { appPortfolioCoinPageSchema } from "@blast/core/modules/social/contracts/app-portfolio.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { createAppCoinPage } from "./app-coin-page.ts";
import { readPortfolioCoinPage } from "./coin-page.ts";
import { readWalletHoldings, walletHoldingExactValue, walletHoldingValue } from "./wallet-holdings.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test("paged and full holdings distinguish missing, stale, zero and sub-cent prices", { skip: !databaseUrl }, async () => {
  // Migrated, so the reads find the trust tables (`verifiedTeamSql`) as production does.
  const { url } = await freshTestDatabase();
  const pool = new Pool({ connectionString: url, max: 1 });
  const now = 1_800_000_000_000;
  const owner = `0x${"ab".repeat(32)}`;
  const cases = [
    { symbol: "UNKNOWN", price: null, decimals: 9, balance: "1000000000", usd: null, exact: null },
    { symbol: "STALE", price: "1", decimals: 9, balance: "1000000000", usd: null, exact: null },
    { symbol: "DUST", price: "0.000000000000123456789", decimals: 9, balance: "1", usd: "0.00", exact: "0.000000000000000000000123456789" },
    { symbol: "TINY", price: "0.12345678901234567890123456789", decimals: 255, balance: "1", usd: "0.00", exact: `0.${"0".repeat(255)}12345678901234567890123456789` },
    { symbol: "ZERO", price: "0", decimals: 9, balance: "1000000000", usd: "0.00", exact: "0" },
    { symbol: "VALUED", price: "2.5", decimals: 9, balance: "2000000000", usd: "5.00", exact: "5" },
  ];
  // The production reader, so its statement guard runs too: a `;` in a SQL comment once failed every live read (503).
  const db = autocommitReader(pool, "social", { prepare: true });
  try {
    await pool.query("INSERT INTO blast_infra_fixture.wallet_sync(owner,timestamp_ms) VALUES ($1,$2)", [owner, now]);
    for (const coin of cases) {
      const type = `0xab::valuation::${coin.symbol}`;
      await pool.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,$3,80001)", [type, owner, coin.balance]);
      await pool.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,symbol,decimals) VALUES ($1,$2,$3)", [type, coin.symbol, coin.decimals]);
      if (coin.price !== null) await pool.query("INSERT INTO blast_infra_fixture.prices VALUES ($1,$2,$3,'pool')", [type, coin.price, coin.symbol === "STALE" ? now - 121_000 : now]);
    }
    const page = await readPortfolioCoinPage(db, [owner], 1, "0xab::valuation::", now);
    const wallet = await readWalletHoldings(db, [owner]);
    assert.equal(page.total, cases.length);
    assert.equal(page.wallet_has_coins, true);
    for (const expected of cases) {
      const coin = page.coins.find(row => row.symbol === expected.symbol)!;
      const holding = wallet.holdings.find(row => row.symbol === expected.symbol)!;
      assert.deepEqual([coin.value_usd, coin.value_usd_exact], [expected.usd, expected.exact], expected.symbol);
      assert.equal(walletHoldingValue(holding, now), expected.usd);
      assert.equal(walletHoldingExactValue(holding, now), expected.exact);
    }
    const absent = await readPortfolioCoinPage(db, [], 1, "USDC", now);
    assert.deepEqual(absent.coins, []);
    assert.equal(absent.wallet_has_coins, false);
    // Two letters that occur only inside the address match nothing; written as a coin type they still find it.
    assert.deepEqual((await readPortfolioCoinPage(db, [owner], 1, "ab", now)).coins, []);
    assert.equal((await readPortfolioCoinPage(db, [owner], 1, "ab::valuation::dust", now)).total, 1);
    const noMatch = await readPortfolioCoinPage(db, [owner], 1, "zzzz", now);
    assert.deepEqual(noMatch.coins, []);
    assert.equal(noMatch.wallet_has_coins, true);
    // A curated coin pairs its curated symbol with its curated name, so Vault BTC (indexed as vBTC, "BTC") never reads vaultBTC · BTC.
    const vault = listedType("vaultBTC");
    await pool.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,$3,80001)", [vault, owner, "100000000"]);
    await pool.query("INSERT INTO blast_infra_fixture.coin_metadata(coin_type,symbol,name,decimals) VALUES ($1,'vBTC','BTC',8)", [vault]);
    // An address pasted without 0x finds its coin from six hex digits; five could be a stray run inside any address.
    assert.deepEqual((await readPortfolioCoinPage(db, [owner], 1, "FEED0BB2", now)).coins.map(row => row.coin_type), [vault]);
    assert.deepEqual((await readPortfolioCoinPage(db, [owner], 1, "feed0", now)).coins, []);
    const curated = await readPortfolioCoinPage(db, [owner], 1, "vault", now);
    assert.deepEqual(curated.coins.map(row => [row.symbol, row.name]), [["vaultBTC", "Vault BTC"]]);
    const filtered = await readPortfolioCoinPage(db, [owner], 1, "DUST", now, true);
    assert.deepEqual(filtered.coins, []);
    assert.equal(filtered.wallet_has_coins, true);
    // A Blast curve coin's row carries its launch id (the curve pool) for /coin/<launch_id>; a coin Blast did not launch carries null.
    const launchId = `0x${"cd".repeat(32)}`;
    const launched = "0xab::launched::CURVE";
    await pool.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,'5',80001)", [launched, owner]);
    await pool.query("INSERT INTO coins (coin_type, decimals, launcher, pool_key, created_checkpoint, created_at_ms) VALUES ($1, 9, '0xc0ffee', $2, 900, 1790000000000)", [launched, `blast_curve:${launchId}`]);
    await pool.query("INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms) VALUES ($1, 'blast_curve', $2, '0x2::sui::SUI', 'migrated', 900, 1790000000000)", [`blast_curve:${launchId}`, launched]);
    // A presale token links to its presale, never to a curve pool that trades it.
    const sold = "0xab::launched::SALE";
    const salePool = `blast_curve:0x${"ef".repeat(32)}`;
    await pool.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,'5',80001)", [sold, owner]);
    await pool.query(`INSERT INTO blast_infra_fixture.presales
      (presale_id,sale_token,quote_type,sale_symbol,sale_name,sale_icon_url,sale_decimals,quote_symbol,quote_decimals,lifecycle,start_ms,end_ms,raise_target,min_commitment,total_commitments,participants,venue,pool_id,updated_checkpoint)
      VALUES ('sold-sale',$1,'0x2::sui::SUI','SALE','Sale','https://example.test/sale.png',9,'SUI',9,'migrated',0,1,1,1,1,1,'bluefin','pool',1)`, [sold]);
    await pool.query("INSERT INTO coins (coin_type, decimals, launcher, pool_key, created_checkpoint, created_at_ms) VALUES ($1, 9, '0xc0ffee', $2, 900, 1790000000000)", [sold, salePool]);
    await pool.query("INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms) VALUES ($1, 'blast_curve', $2, '0x2::sui::SUI', 'migrated', 900, 1790000000000)", [salePool, sold]);
    const rows = (await readPortfolioCoinPage(db, [owner], 1, "0xab::", now)).coins;
    assert.equal(rows.find(row => row.coin_type === launched)?.launch_id, launchId);
    assert.deepEqual(rows.filter(row => row.coin_type === sold).map(row => [row.presale_id, row.launch_id]), [["sold-sale", null]]);
    assert.ok(rows.filter(row => row.coin_type !== launched).every(row => row.launch_id === null));
  } finally {
    await pool.end();
  }
});

test("the app gets the page, the wallets' sync and the 24-hour move of everything they hold in one answer", { skip: !databaseUrl }, async () => {
  const { url } = await freshTestDatabase();
  const pool = new Pool({ connectionString: url, max: 2 });
  const db = autocommitReader(pool, "social", { prepare: true });
  const now = Math.floor(Date.now() / 1_000) * 1_000;
  const [owner, other] = [`0x${"ab".repeat(32)}`, `0x${"ac".repeat(32)}`];
  const { sui, usdc } = PORTFOLIO_COIN_TYPES;
  const readAppCoinPage = createAppCoinPage(() => db);
  const ask = (addresses: string[], search = "", extras: readonly ("sync" | "move" | "days")[] = ["sync", "move", "days"]) =>
    readAppCoinPage({ db, addresses, page: 1, search, nowMs: now, hideSmall: false, extras: new Set(extras) }).then((body) => appPortfolioCoinPageSchema.parse(body));
  try {
    await pool.query("INSERT INTO blast_infra_fixture.wallet_sync(owner,checkpoint,timestamp_ms) VALUES ($1,70,$3),($2,60,$3)", [owner, other, now]);
    await pool.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$3,2000000000,80001),($1,$4,1000000000,80001),($2,$3,5000000,80001)", [sui, usdc, owner, other]);
    await pool.query("INSERT INTO blast_infra_fixture.prices VALUES ($1,2,$2,'pyth') ON CONFLICT (coin_type) DO UPDATE SET usd_price=2, as_of_ms=$2", [sui, now]);
    const bucket = Math.floor((now - 86_400_000) / 300_000) * 300_000 - 300_000;
    await pool.query("INSERT INTO blast_infra_fixture.price_history(coin_type,resolution,bucket_ms,usd_price,as_of_ms,source) VALUES ($1,'5m',$2,1,$2,'pyth')", [sui, bucket]);
    const both = await ask([owner, other]);
    assert.deepEqual(both.wallet_sync, { status: "ready", checkpoint: "60", as_of_ms: now });
    // Three SUI from 1 to 2 dollars, and five dollars that stand still: from 8 to 11.
    assert.deepEqual([both.move_24h?.usd, Math.round(both.move_24h!.pct * 100) / 100], [3, 37.5]);
    assert.deepEqual([both.unavailable, both.coins[0]!.coin_type, both.coins[0]!.balance, both.coins[0]!.change_24h_bps], [[], sui, "3000000000", 10_000]);
    assert.ok(both.coins[0]!.points!.length >= 2);
    assert.equal((await ask([owner, other], "no such coin")).move_24h?.usd, 3, "a search changes the page, not the move");
    const plain = await readPortfolioCoinPage(db, [owner, other], 1, "", now);
    assert.deepEqual((await ask([owner, other], "", ["sync"])).coins, plain.coins);
    assert.deepEqual(Object.keys(plain).sort(), ["coins", "page", "page_size", "total", "wallet_has_coins"], "the website's answer has no new field");
    const unknown = await ask([`0x${"ad".repeat(32)}`]);
    assert.deepEqual([unknown.wallet_sync?.status, unknown.coins, unknown.move_24h], ["syncing", [], null]);
    assert.equal((await ask([])).wallet_sync?.status, "ready");
  } finally {
    await pool.end();
  }
});
