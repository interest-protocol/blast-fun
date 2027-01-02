import assert from "node:assert/strict";
import test from "node:test";

import type { PadCard, SavedPads } from "@blast/core/modules/launchpad-contract/pad-cards.ts";

import { launchId, savedPads } from "../../../test/fixtures/modules/launchpad-market/saved-pads.ts";
import { checkPadListPage, checkPadLists, PAD_LISTS_TO_CHECK } from "./pad-lists-check.ts";
import { createPadLists, padListQuery } from "./pad-lists.ts";

type Answer = { coins: Record<string, unknown>[]; next_offset: number | null; next_cursor: string | null };
const change = (saved: SavedPads, edit: (card: PadCard) => PadCard | null): SavedPads => ({ ...saved, pads: { ...saved.pads, cards: saved.pads.cards.flatMap((card) => edit(card) ?? []) } });
const at = (saved: SavedPads, checkpoint: number): SavedPads => ({ ...saved, pads_checkpoint: checkpoint, provenance: { ...saved.provenance, checkpoint } });
const START = at(savedPads(11, 300), 100);

/** One page of today's: what blast-infra knows is `truth`, and `edit` is what goes wrong on the way. */
async function check(values: Readonly<Record<string, string>>, { before = START, truth = START, after = START, edit = () => undefined }: Readonly<{
  before?: SavedPads; truth?: SavedPads; after?: SavedPads; edit?: (answer: Answer) => void;
}> = {}) {
  const query = new Map(Object.entries({ line: "1", ...values }));
  const kept = [before, after];
  return checkPadListPage({
    saved: async () => kept.shift()!,
    today: async () => {
      const answer = JSON.parse(JSON.stringify(createPadLists(truth).page(padListQuery(query)))) as Answer;
      edit(answer);
      return JSON.stringify(answer);
    },
  }, query);
}
const volume = { sort: "volume", limit: "40" };
const CURVE = { launch_id: launchId(9_999), coin_type: "curve", name: null, symbol: null, launched_ms: 7, graduated_ms: null, raised: "1", target: "2", pad: "blast", special: {} };

test("every list is the same as itself, on every page", async () => {
  const asked: string[] = [];
  let compared = 0;
  const lists = createPadLists(START);
  await checkPadLists({
    saved: async () => START,
    today: async (path) => { asked.push(path); return JSON.stringify(lists.page(padListQuery(new Map(new URL(path, "https://infra.test").searchParams)))); },
  }, new AbortController().signal);
  assert.ok(asked.length > PAD_LISTS_TO_CHECK.length);
  for (const values of PAD_LISTS_TO_CHECK) {
    for (let next: ReadonlyMap<string, string> | null = values; next;) {
      const page = await check(Object.fromEntries(next));
      assert.deepEqual([page.check.outcome, page.check.differences], ["same", []]);
      compared += page.check.compared;
      next = page.next;
    }
  }
  assert.ok(compared > 2_000);
});

test("a coin that trades meanwhile and a price that moves are no difference", async () => {
  const moved = new Set(START.pads.cards.slice(0, 30).map((card) => card.launch_id));
  const traded = (card: PadCard): PadCard => moved.has(card.launch_id) ? { ...card, windows: { ...card.windows, "24h": { volume: "9".repeat(17), buys: 99, sells: 1, traders: 9 } } } : card;
  const rates = new Map([...START.pads.rates].map(([type, rate]) => [type, { ...rate, usd: rate.usd && `${rate.usd}${rate.usd.includes(".") ? "" : "."}7` }]));
  const truth = at(change({ ...START, pads: { ...START.pads, rates }, blast: { ...START.blast, rates } }, traded), 101);
  for (const offset of ["0", "40", "80"]) {
    const { check: found } = await check({ ...volume, offset }, { truth, after: truth });
    assert.deepEqual(found.differences, [], offset);
    if (offset === "0") assert.ok(found.moving > 10);
  }
  // It launched after the first look, or left the list by the second.
  const [gone] = START.pads.cards;
  const without = change(START, (card) => (card.launch_id === gone!.launch_id ? null : card));
  assert.equal((await check(volume, { before: without })).check.outcome, "same");
  assert.equal((await check(volume, { truth: without, after: without })).check.outcome, "same");
});

test("Blast's curves are counted and not compared", async () => {
  const curve = { ...CURVE, quote: { coin_type: "quote::sui", usd_price: START.pads.rates.get("quote::sui")!.usd } };
  const { check: found } = await check(volume, { edit: ({ coins }) => { coins.splice(3, 0, curve); coins.pop(); } });
  assert.deepEqual([found.outcome, found.curves, found.compared], ["same", 1, 39]);
});

const repriced = (saved: SavedPads, usd: string | null): SavedPads => {
  const rates = new Map([...saved.pads.rates].map(([type, rate]) => [type, { ...rate, usd }]));
  return { ...saved, pads: { ...saved.pads, rates }, blast: { ...saved.blast, rates } };
};
const found = async (at: string, ...asked: Parameters<typeof check>) => {
  const { check: { outcome, differences } } = await check(...asked);
  assert.equal(outcome, "different", at);
  assert.ok(differences.some((difference) => difference.at === at), `${at}: ${JSON.stringify(differences[0])}`);
};

test("every kind of mistake is found", async () => {
  await found("place", volume, { edit: ({ coins }) => coins.splice(4, 2, coins[5]!, coins[4]!) });
  // A coin that is saved and that today's list leaves out.
  await found("place", volume, { edit: ({ coins }) => coins.splice(5, 1) });
  await found("place", volume, { edit: (answer) => { answer.next_offset = null; } });
  await found("windows.1h.volume_usd", volume, { edit: ({ coins }) => { (coins[7]!["windows"] as Record<string, Record<string, unknown>>)["1h"]!["volume_usd"] = "0.01"; } });
  await found("price_usd_line.3", volume, { edit: ({ coins }) => { (coins[7]!["price_usd_line"] as unknown[])[3] = "1.25"; } });
  await found("unknown", { ...volume, sort: "new" }, { before: change(START, () => null), after: change(START, () => null) });
  // The saved dollars are wrong both times.
  await found("quote.usd_price", volume, { truth: repriced(START, "2"), before: repriced(START, "1"), after: repriced(START, "1") });
});

test("a page that isn't the one that was asked for is found", async () => {
  const pad = { pad: "popular", limit: "20" };
  const first = JSON.parse(JSON.stringify(createPadLists(START).page(padListQuery(new Map(Object.entries({ ...pad, line: "1" })))))) as Answer;
  await found("place", { ...pad, offset: "20" }, { edit: (answer) => { answer.coins = first.coins; } });
  await found("next", pad, { edit: ({ coins }) => coins.pop() });
  await found("next", pad, { edit: (answer) => { answer.next_offset = 0; } });
  await found("next", { ...pad, sort: "graduation" }, { edit: (answer) => { answer.next_cursor = null; } });
  await found("next", { ...pad, sort: "graduation" }, { edit: (answer) => { answer.next_offset = null; } });
  await found("next", { ...pad, sort: "graduation" }, { edit: (answer) => { answer.next_cursor = `0--7-${launchId(1)}`; } });
  const all = createPadLists(START).whole(padListQuery(new Map([["pad", "popular"]]))).length;
  await found("next", { ...pad, offset: String(all - 20) }, { edit: (answer) => { answer.next_offset = all; } });
});

test("one figure that moved hides no other", async () => {
  // Every coin's holders changed, and so did what every quote was worth a day ago.
  const truth = at(change(START, (card) => ({ ...card, holders: 77 })), 101);
  const after = { ...truth, pads: { ...truth.pads, rates: new Map([...truth.pads.rates].map(([type, rate]) => [type, { ...rate, usd_day_ago: "4.5" }])) } };
  const same = await check(volume, { truth, after });
  assert.deepEqual([same.check.outcome, same.check.compared], ["same", 40]);
  await found("market_cap_usd", volume, { truth, after, edit: ({ coins }) => { coins[2]!["market_cap_usd"] = "1.23"; } });
  await found("place", volume, { truth, after, edit: ({ coins }) => { coins.reverse(); } });
});

/** What blast-infra's list of two coins says, where `between` is how the saved coins were when it was read. */
const PAIR = START.pads.cards.filter((card) => card.pad === "popular" && card.graduated_ms === null).slice(0, 2);
const pair = (checkpoint: number, edit: (card: PadCard, place: number) => PadCard | null = (card) => card): SavedPads =>
  at({ ...START, pads: { ...START.pads, cards: PAIR.flatMap((card, place) => edit(card, place) ?? []) }, blast: { ...START.blast, cards: [] } }, checkpoint);

test("what came and went between the two looks is no difference", async () => {
  // It launched after the first look and graduated before the second.
  const launched = { before: pair(1, (card, place) => (place === 1 ? null : card)), truth: pair(2), after: pair(3, (card, place) => (place === 1 ? { ...card, status: "graduated", graduated_ms: 5 } : card)) };
  assert.deepEqual((await check({ status: "bonding", pad: "popular" }, launched)).check.differences, []);
  // What the coin is called doesn't depend on that.
  const graduated = { before: pair(1), truth: pair(2), after: launched.after };
  assert.deepEqual((await check({ status: "bonding", pad: "popular" }, graduated)).check.differences, []);
  await found("name", { status: "bonding", pad: "popular" }, { ...graduated, edit: ({ coins }) => { coins.find((coin) => coin["launch_id"] === PAIR[1]!.launch_id)!["name"] = "Other"; } });
  // Somebody bought and sold again.
  const bought = { before: pair(1, (card) => ({ ...card, holders: 10, last_trade_ms: 1 })), truth: pair(2, (card) => ({ ...card, holders: 11, last_trade_ms: 2 })), after: pair(3, (card) => ({ ...card, holders: 10, last_trade_ms: 3 })) };
  assert.deepEqual((await check({ pad: "popular" }, bought)).check.differences, []);
  await found("name", { pad: "popular" }, { ...bought, edit: ({ coins }) => { coins[0]!["name"] = "Other"; } });
});

test("a coin that moved has to be somewhere all the same", async () => {
  const traded = { before: pair(1), truth: pair(2), after: pair(3, (card, place) => (place === 0 ? { ...card, last_trade_ms: card.last_trade_ms! + 1 } : card)) };
  const active = { pad: "popular", sort: "active", limit: "2" };
  assert.equal((await check(active, traded)).check.differences.length, 0);
  await found("next", active, { ...traded, edit: (answer) => { answer.coins = answer.coins.filter((coin) => coin["launch_id"] !== PAIR[0]!.launch_id); } });
  await found("next", active, { ...traded, edit: (answer) => { answer.next_offset = 2; } });
});

test("a coin can cross a cursor and come back", async () => {
  const raise = (raised: string, trade: number) => (card: PadCard, place: number): PadCard => ({ ...card, target: "100", raised: place === 0 ? "30" : raised, last_trade_ms: place === 0 ? 1 : trade });
  const after = { pad: "popular", sort: "graduation", limit: "1", cursor: `0-${5n * 10n ** 17n}-7-${launchId(1)}` };
  assert.deepEqual((await check(after, { before: pair(1, raise("40", 1)), truth: pair(2, raise("60", 2)), after: pair(3, raise("40", 3)) })).check.differences, []);
  assert.deepEqual((await check(after, { before: pair(1, raise("60", 1)), truth: pair(2, raise("40", 2)), after: pair(3, raise("60", 3)) })).check.differences, []);
  // One that launched and graduated in between makes a page go on that ends in both looks.
  const launched = { before: pair(1, (card, place) => (place === 1 ? null : card)), truth: pair(2), after: pair(3, (card, place) => (place === 1 ? { ...card, status: "graduated", graduated_ms: 5 } : card)) };
  assert.deepEqual((await check({ status: "bonding", pad: "popular", limit: "1" }, launched)).check.differences, []);
});

test("a trade excuses only what a trade can change", async () => {
  const trade = (ms: number) => (card: PadCard): PadCard => ({ ...card, last_trade_ms: ms });
  const traded = { before: pair(1, trade(1)), truth: pair(2, trade(2)), after: pair(3, trade(3)) };
  const pad = { pad: "popular" };
  assert.deepEqual((await check(pad, { ...traded, edit: ({ coins }) => { coins[0]!["holders"] = 99; (coins[0]!["price_usd_line"] as unknown[])[32] = "7"; } })).check.differences, []);
  await found("windows.24h", pad, { ...traded, edit: ({ coins }) => { coins[0]!["windows"] = {}; } });
  await found("windows", pad, { ...traded, edit: ({ coins }) => { coins[0]!["windows"] = null; } });
  await found("windows.24h.buys", pad, { ...traded, edit: ({ coins }) => { (coins[0]!["windows"] as Record<string, Record<string, unknown>>)["24h"]!["buys"] = null; } });
  await found("liquidity", pad, { ...traded, edit: ({ coins }) => { coins[0]!["liquidity"] = []; } });
  await found("price_usd_line.4", pad, { ...traded, edit: ({ coins }) => { (coins[0]!["price_usd_line"] as unknown[])[4] = "7.5"; } });
  await found("place", pad, { ...traded, edit: ({ coins }) => { coins[1] = coins[0]!; } });
  // Another launchpad's coin can't be here, whatever it did.
  const other = (ms: number) => (card: PadCard, place: number): PadCard => ({ ...card, last_trade_ms: ms, pad: place === 1 ? "suipump" : card.pad });
  await found("unknown", pad, { before: pair(1, other(1)), truth: pair(2, trade(2)), after: pair(3, other(3)) });
});

test("a cursor names the last coin even when that one moved", async () => {
  const graduation = { pad: "popular", sort: "graduation", limit: "1" };
  const raised = { before: pair(1), truth: pair(2), after: pair(3, (card) => ({ ...card, raised: "1", last_trade_ms: card.last_trade_ms! + 1 })) };
  assert.equal((await check(graduation, raised)).check.differences.length, 0);
  await found("next", graduation, { ...raised, edit: (answer) => { answer.next_cursor = `0--7-${launchId(5)}`; } });
  await found("next", graduation, { ...raised, edit: (answer) => { answer.next_cursor = `0-1-${answer.next_cursor!.split("-").slice(2).join("-")}`; } });
});

test("an empty list isn't an empty object", async () => {
  await found("pools", volume, { edit: ({ coins }) => { coins[0]!["pools"] = {}; } });
});

test("an answer whose coins all moved says nothing", async () => {
  const after = at(change(START, (card) => ({ ...card, windows: { ...card.windows, "24h": { volume: "123456789", buys: 50, sells: 50, traders: 9 } } })), 101);
  const { check: { outcome, compared } } = await check({ ...volume, pad: "popular" }, { truth: after, after });
  assert.deepEqual([outcome, compared], ["missed", 0]);
});

test("a curve without a price says nothing about the quote of other coins", async () => {
  const curve = { ...CURVE, quote: { coin_type: "quote::sui", usd_price: null } };
  const { check: { differences } } = await check(volume, { truth: repriced(START, "2"), after: repriced(START, "2"), edit: ({ coins }) => { coins.pop(); coins.push(curve); } });
  assert.deepEqual(differences, []);
});

test("a presale's coin has no place by volume while the two times differ", async () => {
  const later: SavedPads = { ...START, provenance: { ...START.provenance, timestamp_ms: START.pads_timestamp_ms! + 60_000 } };
  const { check: { outcome, compared, moving, presales } } = await check(volume, { before: later, truth: later, after: later });
  assert.deepEqual([outcome, moving, compared + presales], ["same", 0, 40]);
  assert.ok(presales > 0);
  // With one time, or in another order, they all have a place.
  assert.equal((await check(volume)).check.presales, 0);
  assert.equal((await check({ ...volume, sort: "active" }, { before: later, truth: later, after: later })).check.presales, 0);
});

test("saved coins that are behind or ahead of the answer say nothing", async () => {
  for (const [before, after] of [[90, 99], [101, 110]] as const) {
    assert.equal((await check(volume, { before: at(START, before), after: at(START, after) })).check.outcome, "missed");
  }
});

test("a list that fails doesn't stop the next one", async () => {
  let asked = 0;
  await checkPadLists({ saved: async () => START, today: async () => { asked += 1; throw new Error("down"); } }, new AbortController().signal);
  assert.equal(asked, PAD_LISTS_TO_CHECK.length);
  // Nor does one that leads back to where it began, or nowhere.
  const first = JSON.parse(JSON.stringify(createPadLists(START).page(padListQuery(new Map([["sort", "graduation"]]))))) as Answer;
  const bad = (answer: Partial<Answer>, later: Partial<Answer> = answer) => {
    const paths: string[] = [];
    return checkPadLists({ saved: async () => START, today: async (path) => { paths.push(path); return JSON.stringify({ ...first, ...(path.includes("cursor=") ? later : answer) }); } },
      new AbortController().signal, [new Map([["sort", "graduation"]]), new Map([["sort", "new"]])]).then(() => paths);
  };
  assert.equal((await bad({ next_offset: 0 })).length, 2);
  assert.equal((await bad({ next_cursor: "x" })).length, 2);
  // The same page whatever is asked: its cursor is right, and was followed already.
  assert.deepEqual((await bad({}, { next_offset: null })).map((path) => path.includes("cursor=")), [false, true, false]);
  const stopped = new AbortController();
  stopped.abort();
  await checkPadLists({ saved: async () => START, today: async () => { asked += 1; return ""; } }, stopped.signal);
  assert.equal(asked, PAD_LISTS_TO_CHECK.length);
});
