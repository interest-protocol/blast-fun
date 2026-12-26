import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";

import type { QueryResult, QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SOCIAL_TRADE_BASE_COINS, SOCIAL_TRADE_VENUES, tradesInApp } from "@blast/core/modules/social/contracts/trades.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { COIN_METADATA_SQL } from "@blast/server/modules/social/portfolio/coin-metadata.ts";
import { isTradeCoinPage } from "#web/components/social/coins/swap-client.ts";
import { TRADE_PRICES_SQL, TRADE_SALE_COINS_SQL } from "@blast/server/modules/social/trades/coins.ts";
import {
  decodeTradeCoinCursor,
  encodeTradeCoinCursor,
  likePattern,
  searchPatterns,
  parseTradeCoinListQuery,
  readTradeCoinPage,
  TRADE_COIN_LIST_SQL,
  TRADE_COIN_TRUST_SQL,
  TRADE_LAUNCH_RANK_SQL,
  TRADE_SALE_RANK_SQL,
} from "@blast/server/modules/social/trades/coin-list.ts";

/**
 * Social feed R3-33: the picker's coins read (`GET /api/social/trades/coins`)
 * — its query, its keyset cursor and how a row becomes a coin — without a
 * database (the integration test runs it on the fixture `chain_read_v1`).
 */

const NOW = 1_791_000_000_000;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const url = (query: string) => new URL(`https://blast.fun/api/social/trades/coins${query}`);
const refusal = (run: () => unknown, parameter: string) =>
  assert.throws(run, (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_parameter" && error.extra.parameter === parameter);

test("the query: q trimmed, lowercased and without a leading $; limit 1 to 50; a cursor round-trips; anything else is invalid_parameter", () => {
  assert.deepEqual(parseTradeCoinListQuery(url("")), { q: null, cursor: null, limit: 50 });
  assert.deepEqual(parseTradeCoinListQuery(url("?q=%20%24KSTL%20&limit=20")), { q: "kstl", cursor: null, limit: 20 });
  const cursor = encodeTradeCoinCursor({ symbol: "KSTL", presaleId: id(7) });
  assert.deepEqual(parseTradeCoinListQuery(url(`?cursor=${cursor}`)).cursor, { symbol: "KSTL", presaleId: id(7) });
  assert.deepEqual(decodeTradeCoinCursor(cursor), { symbol: "KSTL", presaleId: id(7) });
  refusal(() => parseTradeCoinListQuery(url("?q=")), "q");
  refusal(() => parseTradeCoinListQuery(url("?q=%24")), "q");
  refusal(() => parseTradeCoinListQuery(url(`?q=${"a".repeat(513)}`)), "q");
  refusal(() => parseTradeCoinListQuery(url("?q=a&q=b")), "q");
  refusal(() => parseTradeCoinListQuery(url("?limit=0")), "limit");
  refusal(() => parseTradeCoinListQuery(url("?limit=51")), "limit");
  refusal(() => parseTradeCoinListQuery(url("?limit=5.5")), "limit");
  refusal(() => parseTradeCoinListQuery(url("?cursor=bm9wZQ")), "cursor");
  refusal(() => decodeTradeCoinCursor(Buffer.from(JSON.stringify(["KSTL", "0x12"])).toString("base64url")), "cursor");
  refusal(() => decodeTradeCoinCursor("x".repeat(401)), "cursor");
});

test("a search's % and _ match themselves", () => {
  assert.equal(likePattern("kstl"), "%kstl%");
  assert.equal(likePattern("50%_off\\"), "%50\\%\\_off\\\\%");
  assert.deepEqual(searchPatterns("0xcat"), { name: "%0xcat%", type: "0xcat" }, "a name, or the start of a type");
  assert.deepEqual(searchPatterns("0x577a8add"), { name: null, type: "0x577a8add" }, "an address is never a name");
});

test("Global Search finds a catalog coin by its type with letters missing; a picker does not", async () => {
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(): Promise<QueryResult<Row>> {
      return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
    },
  };
  const search = async (q: string, rest = "&include_launch=1&sort=volume") =>
    (await readTradeCoinPage(db, parseTradeCoinListQuery(url(`?q=${encodeURIComponent(q)}${rest}`)), NOW)).coins.map((coin) => coin.symbol);
  const vault = listedType("vaultBTC");
  for (const typed of [vault, vault.slice(0, -1), vault.slice(0, 68), vault.slice(0, 30), "0xfeed0bb2"]) assert.deepEqual(await search(typed), ["vaultBTC"], typed);
  assert.deepEqual(await search("0x2::sui::SU"), ["SUI"]);
  assert.deepEqual(await search(vault.slice(0, -1), ""), [], "an exact lookup never answers another coin");
  assert.deepEqual(await search(vault.replace("feed", "feee")), []);
  assert.deepEqual(await search(`0x${"0".repeat(55)}feed0bb2`), [], "typed zeros are part of the address, so this is not vaultBTC");
});

test("coin searches accept full types and normalize padded package addresses", () => {
  for (const type of ["0x2::sui::SUI", `${id(2)}::sui::SUI`]) {
    assert.equal(parseTradeCoinListQuery(url(`?q=${encodeURIComponent(type)}`)).q, normalizeStructTag("0x2::sui::SUI"));
  }
  const type = `0x${"a".repeat(64)}::coin::TOKEN`;
  assert.equal(parseTradeCoinListQuery(url(`?q=${type}`)).q, type);
});

test("generic coin searches use the SDK's canonical struct tag", () => {
  const type = "0x0002::coin::Wrapper< 0x000a::token::TOKEN >";
  assert.equal(parseTradeCoinListQuery(url(`?q=${encodeURIComponent(type)}`)).q, normalizeStructTag(type));
});

test("one statement per page through SHOWN_PRESALES; a row is a coin; a price older than 120 s is none; the next cursor is the last row's", async () => {
  const seen: unknown[][] = [];
  const rows = [
    { in_presale: false, trading: true, presale_id: id(1), sale_token: `${id(1)}::coin::AAA`, sale_symbol: "AAA", sale_name: "Aaa", sale_icon_url: "https://i.blast.test/a.png", sale_decimals: 9, usd_price: "0.0021", as_of_ms: String(NOW - 5_000) },
    { in_presale: false, trading: true, presale_id: id(2), sale_token: `${id(2)}::coin::BBB`, sale_symbol: "BBB", sale_name: "Bbb", sale_icon_url: "", sale_decimals: 6, usd_price: "1.5", as_of_ms: String(NOW - 121_000) },
    { in_presale: false, trading: true, presale_id: id(3), sale_token: `${id(3)}::coin::CCC`, sale_symbol: "CCC", sale_name: "Ccc", sale_icon_url: null, sale_decimals: 9, usd_price: null, as_of_ms: null },
  ];
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(text: string, values: readonly unknown[] = []): Promise<QueryResult<Row>> {
      assert.equal(text, TRADE_COIN_LIST_SQL);
      seen.push([...values]);
      const limit = values[3] as number;
      return { rows: rows.slice(0, limit) as unknown as Row[], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
    },
  };
  const page = await readTradeCoinPage(db, { q: "aaa", cursor: null, limit: 2 }, NOW);
  assert.deepEqual(seen, [["%aaa%", null, null, 3, NOW, null, null]], "asks one more than a page to know there is another");
  assert.deepEqual(page.coins, [
    { coin_type: `${id(1)}::coin::AAA`, symbol: "AAA", name: "Aaa", decimals: 9, icon_url: "https://i.blast.test/a.png", usd_price: "0.0021", presale_id: id(1) },
    { coin_type: `${id(2)}::coin::BBB`, symbol: "BBB", name: "Bbb", decimals: 6, icon_url: null, usd_price: null, presale_id: id(2) },
  ]);
  assert.deepEqual(decodeTradeCoinCursor(page.next_cursor!), { symbol: "BBB", presaleId: id(2) });
  const last = await readTradeCoinPage(db, { q: null, cursor: { symbol: "BBB", presaleId: id(2) }, limit: 50 }, NOW);
  assert.deepEqual(seen[1], [null, "BBB", id(2), 51, NOW, null, null]);
  assert.equal(last.next_cursor, null);
  // The read goes through SHOWN_PRESALES (T-020's guard), migrated sales only, keyset ordered.
  assert.match(TRADE_COIN_LIST_SQL, /FROM \(SELECT \* FROM chain_read_v1\.presales\s+WHERE sale_decimals IS NOT NULL/);
  assert.match(TRADE_COIN_LIST_SQL, /p\.lifecycle = 'migrated'/);
  // An Aftermath DAO-fee pool's coin trades in the app through its pool, so it is listed once its pool is known.
  const venues = /p\.venue IN \('cetus', 'bluefin', 'aftermath'\)\s+AND \(p\.venue <> 'aftermath' OR p\.pool_id IS NOT NULL\)/;
  assert.match(TRADE_COIN_LIST_SQL, venues);
  assert.match(TRADE_SALE_COINS_SQL, /p\.lifecycle = 'migrated' AND p\.venue IN/);
  assert.match(TRADE_SALE_COINS_SQL, venues);
  assert.deepEqual([...SOCIAL_TRADE_VENUES], ["cetus", "bluefin", "aftermath"]);
  assert.deepEqual(["cetus", "Bluefin", "aftermath", "Aftermath", "uniswap", null, ""].map(tradesInApp), [true, true, true, true, false, false, false]);
  assert.match(TRADE_COIN_LIST_SQL, /ORDER BY left\(coalesce\(p\.sale_symbol, ''\), 32\) COLLATE "C", p\.presale_id COLLATE "C"/);
  assert.match(TRADE_COIN_LIST_SQL, /\(left\(coalesce\(p\.sale_symbol, ''\), 32\) COLLATE "C", p\.presale_id COLLATE "C"\) > /);
  assert.doesNotMatch(TRADE_COIN_LIST_SQL, /OFFSET/);
});


test("a ranked search puts real coins above copies, then the most traded in 24 hours, and cuts the page last", async (t) => {
  const launch = (n: number, symbol: string, more: object = {}) => ({ coin_type: `${id(n)}::coin::C${n}`, launch_id: id(n), symbol, name: symbol, icon_url: null, decimals: 9, verified_team: false, ...more });
  const sale = (n: number, symbol: string, more: object = {}) => ({ in_presale: false, trading: true, presale_id: id(n), sale_token: `${id(n)}::coin::S${n}`, sale_symbol: symbol, sale_name: symbol, sale_icon_url: null, sale_decimals: 9, usd_price: null, as_of_ms: null, verified_team: false, ...more });
  const launches = [launch(1, "YAK"), launch(2, "YAKI"), launch(3, "BYAK"), launch(4, "BYAK")];
  const sales = [sale(5, "ZYAK", { verified_team: true }), sale(6, "AYAK"), sale(7, "MYAK")];
  const traded: Record<string, string> = { [launches[3]!.coin_type]: "812.5", [sales[2]!.sale_token]: "240" };
  let volumeReads = 0;
  let watermark = Promise.resolve();
  const dbWith = (volumes: "read" | "fails", found = { launches, sales }): ReadableDatabase => ({
    async read<Row extends QueryResultRow>(text: string, values: readonly unknown[] = []): Promise<QueryResult<Row>> {
      let rows: readonly object[] = [];
      if (text === TRADE_LAUNCH_RANK_SQL) rows = found.launches;
      else if (text === TRADE_SALE_RANK_SQL) rows = found.sales;
      else if (text.includes("FROM chain_read_v1.watermark")) {
        await watermark;
        rows = [{ market_checkpoint: "5", market_timestamp_ms: String(NOW), presale_checkpoint: "5", presale_timestamp_ms: String(NOW), has_dex_volume: true }];
      }
      else if (text.includes("chain_read_v1.dex_swap_volume s")) {
        volumeReads += 1;
        if (volumes === "fails") throw new Error("statement timeout");
        rows = (values[0] as string[]).filter((type) => traded[type]).map((coin_type) => ({ coin_type, usd: traded[coin_type], complete: true, swaps: "1" }));
      }
      return { rows: rows as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    },
  });
  const search = async (db: ReadableDatabase, query: string) => {
    const page = await readTradeCoinPage(db, parseTradeCoinListQuery(url(query)), NOW);
    assert.equal(page.next_cursor, null);
    return page.coins.map((coin) => `${coin.symbol} ${Number(coin.launch_id ?? coin.presale_id)}`);
  };
  const ranked = ["YAK 1", "ZYAK 5", "BYAK 4", "MYAK 7", "YAKI 2", "BYAK 3", "AYAK 6"];
  assert.deepEqual(await search(dbWith("read"), "?q=yak&include_launch=1&sort=volume"), ranked);
  assert.deepEqual(await search(dbWith("read"), "?q=yak&include_launch=1&sort=volume&limit=3"), ranked.slice(0, 3), "a small page is the top of the full one");
  const unranked = ["YAK 1", "ZYAK 5", "YAKI 2", "BYAK 3", "BYAK 4", "AYAK 6", "MYAK 7"];
  assert.deepEqual(await search(dbWith("fails"), "?q=yak&include_launch=1&sort=volume"), unranked, "no volume, no failed search");
  volumeReads = 0;
  assert.deepEqual(await search(dbWith("read", { launches: [launches[0]!], sales: [] }), "?q=yak&include_launch=1&sort=volume"), ["YAK 1"]);
  assert.equal(volumeReads, 0, "one coin has no order to settle");
  // An ecosystem coin the search names is ranked with the rest, so every page size starts the same way.
  const suix = launch(8, "SUIX", { verified_team: true });
  const su = launch(9, "SU");
  traded[su.coin_type] = "99999";
  const symbols = async (query: string) => (await readTradeCoinPage(dbWith("read", { launches: [suix, su], sales: [] }), parseTradeCoinListQuery(url(`${query}&include_launch=1&sort=volume`)), NOW)).coins.map((coin) => coin.symbol);
  const full = await symbols("?q=su");
  assert.deepEqual(full.slice(0, 2), ["SUI", "SU"]);
  assert.ok(full.indexOf("SUIX") < full.indexOf("suiTETHER"), "a checked team stands above an unmarked catalog coin");
  for (const limit of [1, 5]) assert.deepEqual(await symbols(`?q=su&limit=${limit}`), full.slice(0, limit));
  assert.deepEqual(parseTradeCoinListQuery(url("?q=yak&sort=price")), parseTradeCoinListQuery(url("?q=yak")), "an order it does not know changes nothing");

  // Past its budget the page answers without volumes, and the volume query never starts.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release = () => {};
  watermark = new Promise<void>((resolve) => { release = resolve; });
  volumeReads = 0;
  const late = search(dbWith("read"), "?q=yak&include_launch=1&sort=volume");
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1_000);
  assert.deepEqual(await late, unranked);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(volumeReads, 0);
});

test("a search's first page leads with the ecosystem coins it names, even with no Blast coin trading", async () => {
  const sale = { in_presale: false, trading: true, presale_id: id(5), sale_token: `${id(5)}::coin::SUIMEME`, sale_symbol: "SUIMEME", sale_name: "Sui meme", sale_icon_url: null, sale_decimals: 9, quote_symbol: "SUI", quote_type: SOCIAL_TRADE_BASE_COINS.sui, usd_price: null, as_of_ms: null };
  const dbWith = (sales: readonly unknown[]): ReadableDatabase => ({
    async read<Row extends QueryResultRow>(text: string, values: readonly unknown[] = []): Promise<QueryResult<Row>> {
      const rows = text === TRADE_COIN_LIST_SQL ? sales.slice(0, values[3] as number)
        : text === TRADE_PRICES_SQL ? [{ coin_type: SOCIAL_TRADE_BASE_COINS.sui, usd_price: "3.1", as_of_ms: String(NOW) }] : [];
      return { rows: rows as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    },
  });
  const none = await readTradeCoinPage(dbWith([]), parseTradeCoinListQuery(url("?q=SUI")), NOW);
  assert.deepEqual(none.coins[0], { coin_type: SOCIAL_TRADE_BASE_COINS.sui, symbol: "SUI", name: "Sui", decimals: 9, icon_url: coreCoin(SOCIAL_TRADE_BASE_COINS.sui)!.logoUrl, usd_price: "3.1", presale_id: null });
  assert.ok(none.coins.some((coin) => coin.symbol === "suiTETHER") && none.coins.every((coin) => coin.presale_id === null));
  assert.deepEqual(createSocialValidator().validate("trade-coin-page", none), { valid: true, errors: [] });
  const sales = [5, 6, 7, 8].map((n) => ({ ...sale, presale_id: id(n), sale_token: `${id(n)}::coin::SUI${n}`, sale_symbol: `SUI${n}` }));
  const shared = await readTradeCoinPage(dbWith(sales), { q: "sui", cursor: null, limit: 5 }, NOW);
  assert.deepEqual(shared.coins.map((coin) => coin.symbol), ["SUI", "suiTETHER", "SUI5", "SUI6", "SUI7"], "exact ticker, then ticker prefixes, at most half the page, so Blast coins still show");
  assert.deepEqual(decodeTradeCoinCursor(shared.next_cursor!), { symbol: "SUI7", presaleId: id(7) }, "the next page resumes after the last sale shown");
  for (const q of ["Just One Coin", "JustOneCoin"]) {
    const page = await readTradeCoinPage(dbWith([]), parseTradeCoinListQuery(url(`?q=${q}`)), NOW);
    assert.equal(page.coins[0]?.symbol, "SOLO");
    assert.equal(page.coins[0]?.name, "Just One Coin");
  }
  for (const q of ["vault", "vaultBTC", "BTC"]) {
    const page = await readTradeCoinPage(dbWith([]), parseTradeCoinListQuery(url(`?q=${q}`)), NOW);
    assert.equal(page.coins[0]!.symbol, "vaultBTC", `"${q}" finds Vault BTC by its curated ticker`);
  }
  // A Blast coin whose ticker is exactly "BTC" still follows the curated Bitcoin coins, so it never stands in for one.
  const btc = await readTradeCoinPage(dbWith([{ ...sale, presale_id: id(9), sale_token: `${id(9)}::coin::BTC`, sale_symbol: "BTC", sale_name: "Blast BTC" }]), parseTradeCoinListQuery(url("?q=BTC")), NOW);
  assert.deepEqual(btc.coins.map((coin) => [coin.symbol, coin.presale_id !== null]), [
    ["vaultBTC", false], ["BTC", true],
  ]);
});

test("exact wallet-coin lookups share quote eligibility, including base, curated ecosystem and high-precision indexed coins", async () => {
  const brook = coreCoin(listedType("BROOK"))!;
  const validator = createSocialValidator();
  const type = `${id(99)}::coin::TOKEN`;
  const metadata = { coin_type: type, symbol: "TOKEN", name: "Indexed token", decimals: 24, icon_url: "https://blast.test/token.png", is_presale: false };
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(text: string, values: readonly unknown[] = []): Promise<QueryResult<Row>> {
      let rows: unknown[] = [];
      if (text === COIN_METADATA_SQL && (values[0] as string[]).includes(type)) rows = [metadata];
      else assert.ok([TRADE_COIN_LIST_SQL, TRADE_PRICES_SQL, TRADE_SALE_COINS_SQL, COIN_METADATA_SQL, TRADE_COIN_TRUST_SQL].includes(text));
      return { rows: rows as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    },
  };
  for (const coinType of [SOCIAL_TRADE_BASE_COINS.sui, SOCIAL_TRADE_BASE_COINS.usdc, brook.coinType, type]) {
    const page = await readTradeCoinPage(db, parseTradeCoinListQuery(url(`?q=${encodeURIComponent(coinType)}`)), NOW);
    assert.equal(page.coins.length, 1, coinType);
    assert.equal(page.coins[0]!.coin_type, coinType);
    assert.equal(page.coins[0]!.presale_id, null);
    assert.equal(page.coins[0]!.usd_price, coinType === SOCIAL_TRADE_BASE_COINS.usdc ? "1" : null);
    assert.equal(isTradeCoinPage(page), true, "the browser accepts the quote server's metadata precision");
    assert.deepEqual(validator.validate("trade-coin-page", page), { valid: true, errors: [] });
    if (coinType === type) assert.equal(page.coins[0]!.decimals, 24);
    if (coinType === brook.coinType) assert.deepEqual([page.coins[0]!.name, page.coins[0]!.decimals, page.coins[0]!.icon_url], [brook.name, 6, brook.logoUrl], "unindexed ecosystem coins use the curated identity");
    assert.equal(page.next_cursor, null);
  }
  for (const excluded of [{ ...metadata, is_presale: true }, { ...metadata, decimals: null }]) {
    Object.assign(metadata, excluded);
    const page = await readTradeCoinPage(db, { q: type, cursor: null, limit: 50 }, NOW);
    assert.deepEqual(page.coins, [], "non-trading presales and unknown decimals remain ineligible");
  }
});


test("a coin that trades says nothing about its sale; one whose sale is not open yet or is over says it has no market", async () => {
  const row = (n: number, trading: boolean) => ({ in_presale: false, trading, presale_id: id(n), sale_token: `${id(n)}::coin::C${n}`, sale_symbol: `C${n}`, sale_name: `C${n}`, sale_icon_url: null, sale_decimals: 9, quote_symbol: "USDC", quote_type: SOCIAL_TRADE_BASE_COINS.usdc, usd_price: null, as_of_ms: null, verified_team: false });
  const rows = [row(1, true), row(2, false)];
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string): Promise<QueryResult<Row>> {
      return { rows: (sql === TRADE_SALE_RANK_SQL ? rows : []) as unknown as Row[], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
    },
  };
  const page = await readTradeCoinPage(db, parseTradeCoinListQuery(url("?q=0x00000000&include_launch=1&sort=volume")), NOW);
  const sales = page.coins.filter((coin) => coin.presale_id !== null);
  assert.deepEqual(sales.map((coin) => [coin.symbol, "in_presale" in coin, coin.in_presale]), [["C1", false, undefined], ["C2", true, false]]);
  assert.ok(sales.every((coin) => !("quote_type" in coin)), "only an open sale names what it raises in");
  assert.deepEqual(createSocialValidator().validate("trade-coin-page", page), { valid: true, errors: [] });
});

test("exact open-presale lookups retain the commit-flow gate", async () => {
  const type = `${id(7)}::coin::OPEN`;
  const row = { in_presale: true, trading: false, presale_id: id(7), sale_token: type, sale_symbol: "OPEN", sale_name: "Open sale", sale_icon_url: null, sale_decimals: 9, quote_symbol: "USDC", quote_type: SOCIAL_TRADE_BASE_COINS.usdc, usd_price: null, as_of_ms: null };
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string): Promise<QueryResult<Row>> {
      assert.equal(sql, TRADE_COIN_LIST_SQL, "an open presale must not fall back to wallet-coin metadata");
      return { rows: [row] as unknown as Row[], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    },
  };
  const page = await readTradeCoinPage(db, { q: type, cursor: null, limit: 50 }, NOW);
  assert.equal(page.coins[0]!.in_presale, true);
  assert.equal(page.coins[0]!.quote_type, SOCIAL_TRADE_BASE_COINS.usdc);
  assert.equal(page.next_cursor, null);
});
