import assert from "node:assert/strict";
import test from "node:test";

import { CursorError } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { padCardSchema } from "@blast/core/modules/launchpad-contract/pad-cards.ts";
import { PAD_HOME_LIST_NAMES, PAD_HOME_SCOPES, padHomePageSchema, padHomeQuery } from "@blast/core/modules/launchpad-contract/pad-home.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";

import { launchId, SAVED_NOW_MS, savedPads } from "../../../test/fixtures/modules/launchpad-market/saved-pads.ts";
import { homeOrder, type Rankable } from "../social/home/rank.ts";
import { createPadLists, padListQuery, type PadListSort } from "./pad-lists.ts";

const all = (values: Readonly<Record<string, string>> = {}) => padListQuery(new Map(Object.entries({ limit: "100", ...values })));
const idsOf = (page: Readonly<{ coins: readonly Readonly<Record<string, unknown>>[] }>) => page.coins.map((coin) => coin["launch_id"]);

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
    [coin?.["price_usd"], coin?.["market_cap_usd"], coin?.["progress_bps"], coin?.["liquidity"], coin?.["price_usd_day_ago"]],
    ["0.0000075", "7500.00", 2777, { quote: "2500000000000", coin: null, usd: "3750.00" }, null],
  );
  assert.deepEqual(coin?.["windows"], {
    "5m": { ...card.windows["5m"], volume_usd: "0.00" }, "1h": { ...card.windows["1h"], volume_usd: "315.00" }, "24h": { ...card.windows["24h"], volume_usd: "4650.00" },
  });
  // What is only for the server stays here, and so does what a card says and this doesn't know.
  for (const name of ["valued_supply", "price_day_ago", "closes", "next_ms", "first_ms", "price_usd_line", "past_line"]) assert.ok(!(name in coin!), name);
});

test("Movers and Most holders go by the website's rules", () => {
  const lists = createPadLists(savedPads(5, 600));
  const rows = [0, 100, 200, 300, 400, 500].flatMap((offset) => lists.page({ ...all(), offset }).coins) as unknown as readonly Readonly<{
    launch_id: string; launched_ms: number; holders: number | null; price_usd: string | null; price_usd_day_ago: string | null; windows: { "24h": { volume_usd: string | null } };
  }>[];
  assert.equal(rows.length, 600);
  const dollars = (row: (typeof rows)[number]) => Number(row.windows["24h"].volume_usd ?? 0);
  const rankable = new Map(rows.map((row): [string, Rankable] => [row.launch_id, {
    coinType: row.launch_id, score: 0, inputs: { volume: dollars(row), breadth: 0, activity: 0, recency: 0 }, latestMs: null, launchedMs: row.launched_ms, holders: row.holders,
  }]));
  const byId = new Map(rows.map((row) => [row.launch_id, row]));
  const listed = (sort: PadListSort) => lists.whole({ ...all(), sort }).map(({ launch_id: id }) => id);
  // Two places that are equal to the cent can stand either way, because the list compares whole amounts.
  const inOrder = (ids: readonly string[], unlike: (a: string, b: string) => number) => ids.forEach((id, place) => assert.ok(place === 0 || unlike(ids[place - 1]!, id) <= 0, `${place}`));

  const held = homeOrder("held");
  const holders = listed("holders");
  assert.equal(new Set(holders).size, 600);
  inOrder(holders, (a, b) => dollars(byId.get(a)!) === dollars(byId.get(b)!) && byId.get(a)!.holders === byId.get(b)!.holders ? 0 : held(rankable.get(a)!, rankable.get(b)!));

  const gain = (id: string) => { const row = byId.get(id)!; return dollars(row) > 1_000 ? changeBps(row.price_usd, row.price_usd_day_ago) ?? -Infinity : -Infinity; };
  const movers = listed("movers");
  assert.equal(new Set(movers).size, 600);
  assert.ok(movers.filter((id) => gain(id) > -Infinity).length > 20);
  inOrder(movers, (a, b) => (gain(a) === gain(b) ? dollars(byId.get(b)!) - dollars(byId.get(a)!) : gain(b) - gain(a)));
});

test("coins asked for by type are all on one page, whichever launchpads count", () => {
  const saved = savedPads(9, 200);
  const types = [...new Set(saved.pads.cards.map((card) => card.coin_type))].slice(0, 50).map((type) => type);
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
