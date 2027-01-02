import assert from "node:assert/strict";
import test from "node:test";

import { CursorError } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { padCardSchema, type PadCard, type SavedPads } from "@blast/core/modules/launchpad-contract/pad-cards.ts";
import { PAD_HOME_LIST_NAMES, PAD_HOME_SCOPES, padHomePageSchema, padHomeQuery } from "@blast/core/modules/launchpad-contract/pad-home.ts";

import { launchId, SAVED_NOW_MS, savedPads } from "../../../test/fixtures/modules/launchpad-market/saved-pads.ts";
import { createPadLists, padListQuery, type PadListPage, type PadListSort } from "./pad-lists.ts";

const all = (values: Readonly<Record<string, string>> = {}) => padListQuery(new Map(Object.entries({ limit: "100", ...values })));
const idsOf = (page: PadListPage) => page.coins.map((coin) => coin.launch_id);

test("Home's lists are pages that the app's Home accepts", () => {
  const lists = createPadLists(savedPads(3, 300));
  for (const scope of PAD_HOME_SCOPES) {
    for (const name of PAD_HOME_LIST_NAMES) {
      const page = padHomePageSchema.parse(JSON.parse(JSON.stringify(lists.page(padListQuery(padHomeQuery(scope, name))))));
      assert.ok(page.coins.length > 0 || (scope === "blast" && name === "bonding"), `${scope} ${name}`);
      assert.ok(scope === "all" || page.coins.every(({ pad }) => pad === scope));
      assert.ok(page.coins.every(({ price_usd_line: line }) => line?.length === 33));
    }
  }
});

test("a coin has the figures of blast-infra's own example", () => {
  const window = (volume: string, buys: number, sells: number, traders: number) => ({ volume, buys, sells, traders });
  const card = padCardSchema.parse({
    launch_id: launchId(1), pad: "suipump", coin_type: "moon", name: "Moon", symbol: "MOON", icon_url: null, decimals: "6", creator: null, status: "bonding",
    launched_ms: 1, opens_ms: null, graduated_ms: null, raised: "2500000000000", target: "9000000000000", supply: "1000000000000000", price: "0.005", last_trade_ms: 2,
    holders: 29, top10_bps: "3120", dev: {}, pools: [], special: {}, quote: { coin_type: "sui", symbol: "SUI", decimals: "9" }, valued_supply: "1000000000000000",
    price_day_ago: null, price_usd_start: "0.0000041", windows: { "5m": window("0", 0, 0, 0), "1h": window("210000000000", 4, 2, 5), "24h": window("3100000000000", 61, 23, 37) },
    liquidity: { quote: "2500000000000", coin: null }, next_ms: null, closes: [], past_line: null, first_ms: 5,
  });
  const [coin] = createPadLists({
    pads: { cards: [card], rates: new Map([["sui", { usd: "1.5", usd_day_ago: null }]]) }, blast: { cards: [], rates: new Map() },
    pads_checkpoint: 1, pads_timestamp_ms: SAVED_NOW_MS, provenance: { checkpoint: 1, timestamp_ms: SAVED_NOW_MS },
  }).page(all()).coins;
  assert.deepEqual(
    [coin?.price_usd, coin?.market_cap_usd, coin?.progress_bps, coin?.liquidity, coin?.price_usd_day_ago],
    ["0.0000075", "7500.00", 2777, { quote: "2500000000000", coin: null, usd: "3750.00" }, null],
  );
  assert.deepEqual(coin?.windows, {
    "5m": { ...card.windows["5m"], volume_usd: "0.00" }, "1h": { ...card.windows["1h"], volume_usd: "315.00" }, "24h": { ...card.windows["24h"], volume_usd: "4650.00" },
  });
  // What is only for the server stays here, and so does what a card says and this doesn't know.
  for (const name of ["valued_supply", "price_day_ago", "closes", "next_ms", "first_ms", "price_usd_line", "past_line"]) assert.ok(!(name in coin!), name);
});

test("Movers and Most holders go by the website's rules, equal coins too", () => {
  const usd = "quote::usdc";
  const [base] = savedPads(1, 2).pads.cards;
  const coin = (place: number, change: Partial<PadCard> & Readonly<{ dollars?: string; traders?: number }>): PadCard => {
    const { dollars = "1500", traders = 1, ...fields } = change;
    return {
      ...base!, launch_id: launchId(place), coin_type: `${launchId(100 - place)}::coin::COIN`, decimals: "6", quote: { coin_type: usd, symbol: "USDC", decimals: "6" },
      launched_ms: 1_000, holders: 5, price: "2", price_day_ago: "1", valued_supply: "1000000", last_trade_ms: SAVED_NOW_MS - 1_000,
      windows: { ...base!.windows, "24h": { volume: `${dollars}000000`, buys: traders === 0 ? 0 : 9, sells: 0, traders } }, ...fields,
    };
  };
  const listed = (sort: PadListSort, cards: readonly PadCard[]) => createPadLists({
    pads: { cards, rates: new Map([[usd, { usd: "1", usd_day_ago: "1" }]]) }, blast: { cards: [], rates: new Map() },
    pads_checkpoint: 1, pads_timestamp_ms: SAVED_NOW_MS, provenance: { checkpoint: 1, timestamp_ms: SAVED_NOW_MS },
  }).whole({ ...all(), sort }).map(({ launch_id: id }) => Number(BigInt(id)));
  assert.deepEqual(listed("movers", [
    coin(1, { price: "1.5" }), coin(2, { launched_ms: 9_000 }), coin(3, { traders: 2 }), coin(4, { dollars: "1600" }),
    // Too little traded for its change to count, a loss, no price a day ago, and nobody traded.
    coin(5, { price: "9", dollars: "1000" }), coin(6, { price: "0.5" }), coin(7, { price_day_ago: null, dollars: "5000" }), coin(8, { dollars: "0", traders: 0, last_trade_ms: null }),
  ]), [4, 3, 2, 1, 6, 7, 5, 8]);
  // Nothing tells these apart but what all of their coins are worth, burnt ones too.
  const idle = { dollars: "0", traders: 0, price: "1" };
  assert.deepEqual(listed("movers", [coin(1, { ...idle, supply: "900000000", valued_supply: "1000000" }), coin(2, { ...idle, supply: "2000000", valued_supply: "2000000" })]), [1, 2]);
  // Nor does it matter which of two was traded last, when that was more than a day ago. Then the coin type decides.
  assert.deepEqual(listed("movers", [coin(1, { ...idle, last_trade_ms: 9 }), coin(2, { ...idle, last_trade_ms: 8 })]), [2, 1]);
  assert.deepEqual(listed("holders", [
    coin(1, { holders: 9 }), coin(2, { holders: 9, dollars: "1600" }), coin(3, { holders: 9, launched_ms: 9_000 }), coin(4, { holders: 9 }), coin(5, { holders: null }), coin(6, { holders: 0 }), coin(7, { holders: 10 }),
  // 4 comes before 1, because its coin type does.
  ]), [7, 2, 3, 4, 1, 6, 5]);
});

test("Blast's coins have their own time and dollars", () => {
  const saved = savedPads(3, 300);
  const later = SAVED_NOW_MS + 90 * 60_000;
  const moved: SavedPads = { ...saved, blast: { ...saved.blast, rates: new Map([...saved.blast.rates].map(([type, rate]) => [type, { ...rate, usd: "3" }])) }, provenance: { checkpoint: 10, timestamp_ms: later } };
  const rowsOf = (from: SavedPads, pad: string) => createPadLists(from).page(all({ pad, line: "1" })).coins;
  assert.deepEqual(rowsOf(moved, "popular"), rowsOf(saved, "popular"));
  rowsOf(moved, "blast").forEach((coin, place) => {
    assert.equal(coin.quote.usd_price, coin.quote.coin_type === "quote::unpriced" ? null : "3");
    // Two slots later: what was the third place is the first.
    assert.deepEqual(coin.price_usd_line, [...rowsOf(saved, "blast")[place]!.price_usd_line!.slice(2), null, null]);
  });
});

test("coins asked for by type are all on one page, whichever launchpads count", () => {
  const saved = savedPads(9, 200);
  const types = [...new Set(saved.pads.cards.map((card) => card.coin_type))].slice(0, 50);
  const query = padListQuery(new Map([["coin_types", types.join(",")], ["ungraduated", "blast"]]));
  const wanted = [...saved.pads.cards, ...saved.blast.cards].filter((card) => types.includes(card.coin_type)).map((card) => card.launch_id);
  assert.deepEqual(idsOf(createPadLists(saved).page(query)).sort(), wanted.slice().sort());
  assert.ok(wanted.length > 25);
});

test("a place that no page wrote is refused", () => {
  const ask = (cursor: string) => () => padListQuery(new Map([["sort", "graduation"], ["cursor", cursor]]));
  assert.doesNotThrow(ask(`0-5-7-${launchId(1)}`));
  assert.doesNotThrow(ask(`2--7-${launchId(1)}`));
  for (const cursor of [`0-05-7-${launchId(1)}`, `0-5-07-${launchId(1)}`, `0-1000000000000000001-7-${launchId(1)}`, `3-5-7-${launchId(1)}`, "x"]) assert.throws(ask(cursor), CursorError, cursor);
  assert.throws(() => padListQuery(new Map([["sort", "movers"]])), CursorError);
});

test("the spaces around a search don't count", () => {
  const lists = createPadLists(savedPads(3, 300));
  assert.deepEqual(idsOf(lists.page(all({ q: "  moon　" }))), idsOf(lists.page(all({ q: "moon" }))));
  assert.deepEqual(idsOf(lists.page(all({ q: "   " }))), idsOf(lists.page(all())));
});
