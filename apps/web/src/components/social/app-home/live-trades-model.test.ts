import assert from "node:assert/strict";
import { test } from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeActivityStreamEvent } from "@blast/core/modules/social/contracts/home.ts";

import { ANSWER_TTL_MS } from "../buy-alerts/tape-names.ts";
import { landedOver } from "./posts/home-feed.ts";
import { boardTrades, earlyFill, followedTrades, heldTrades, keepParts, landedAfter, landTrade, liveTradeId, LIVE_KEPT, mergeTrades, nameLapses, readTrades, settleTrades, tradeLine, tickerFill, withoutNobody, type LiveTrade, type ReadEvent } from "./live-trades-model.ts";

const NOW = 1_800_000_000_000;
const TYPE = `0x${"a".repeat(64)}::moon::MOON`;
const WALLET = `0x${"7".repeat(64)}`;
const coin = { coin_type: TYPE, presale_id: null, symbol: "MOON", name: "Moon", icon_url: null };
const nobody = { trades: new Map(), naming: true };
const shows = () => false;
const AT = { nowMs: NOW, namedAtMs: 0 };

const event = (over: Partial<HomeActivityStreamEvent> = {}) => ({
  activity_id: "100:4:0:0", entry_id: "a:100:4:0:0", kind: "trade_buy", occurred_at_ms: NOW - 60_000, digest: null,
  quote: { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "10000000000", usd: "30.00" },
  tokens: "1000000000000", refund: null, has_why: false,
  actor: { type: "address", address: WALLET, short: "0x7777…7777" },
  coin: { ...coin, chain: "sui", network: "mainnet", lifecycle: "live", decimals: 9 },
  ...over,
}) as HomeActivityStreamEvent;

const sui = (atoms: string) => ({ quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms });
const fills = (usd: number | null, position = "100:4:0:0") => new Map([[position, { usd, quote: sui("10000000000") }]]);
const landed = (over: Partial<LiveTrade> = {}): LiveTrade => ({
  id: liveTradeId("100:4:0:0", TYPE, "buy"), side: "buy", atMs: NOW, fills: fills(30), coin, capUsd: null, wallet: WALLET, ...over,
});
/** The same trade as Following reports it, with the market cap the server recorded. */
const tapeEvent = (cap: string | null, over: Partial<HomeActivityStreamEvent> = {}) => ({
  ...event({ actor: { type: "account", callsign: "mooncat", avatar_url: null } as never, ...over }), market_cap_usd: cap,
}) as never;
/** One whole answer of the server; `more`: it stopped at its limit. */
const read = (events: readonly ReadEvent[], more = false) => readTrades({ events, saidAtMs: NOW, more });
const amountOf = (trade: LiveTrade) => tradeLine(trade, nobody, AT, shows).amount;

const quiet = (type: string, atMs: number) => ({
  ...coin, coin_type: type, quote: { type: "0x2::sui::SUI" }, last_trade: { side: "sell", usd: "8.00", at_ms: atMs },
}) as unknown as AppHomeCoin;

const quietTrade = (atMs: number) => boardTrades([quiet("0xb::b::B", atMs)])[0]!;

test("a transaction that filled in parts is one trade, in dollars or in the coin it was paid in", () => {
  const trades = read([event({ activity_id: "100:4:1:0" }), event(), event({ activity_id: "100:5:0:0", kind: "trade_sell" })]);
  assert.deepEqual(trades.map((trade) => [trade.side, amountOf(trade)]), [["sell", "$30"], ["buy", "$60"]]);
  const quote = { ...event().quote!, usd: null };
  assert.equal(amountOf(read([event({ quote }), event({ quote, activity_id: "100:4:1:0" })])[0]!), "20 SUI", "no dollar price: every part counts");
});

test("a coin's next trade on the board is another trade, never the one a reader holds", () => {
  const held = [quietTrade(NOW - 60_000)];
  const bought = boardTrades([{ ...quiet("0xb::b::B", NOW), last_trade: { side: "buy", usd: "8.00", at_ms: NOW } } as unknown as AppHomeCoin]);
  assert.equal(heldTrades(held, bought), held);
  assert.equal(landedOver(held, [...bought, ...held]), 1, "it waits behind the button");
  assert.equal(quietTrade(NOW).id, quietTrade(NOW).id);
});

test("a trade that both feeds bring counts once, at the market cap the server recorded", () => {
  for (const events of [[event(), tapeEvent("45000.00")], [tapeEvent("45000.00"), event()]]) {
    const [trade, ...rest] = read(events);
    assert.deepEqual([rest.length, amountOf(trade!), trade!.capUsd], [0, "$30", 45_000]);
  }
  assert.equal(read([event()])[0]!.capUsd, null, "no market cap was recorded, so none is made up");
});

test("trades of one checkpoint keep their order on chain, and a late report is no news over a newer trade", () => {
  const of = (cursor: string, kind: "trade_buy" | "trade_sell" = "trade_buy") => event({ activity_id: cursor, kind, occurred_at_ms: NOW });
  const slots = (trades: readonly LiveTrade[]) => trades.map(({ id }) => id.split("|")[0]);
  const both = read([of("42:9:0:0"), of("42:10:0:0")]);
  assert.deepEqual(slots(mergeTrades(both, [], [])), ["42:10", "42:9"]);
  assert.deepEqual(slots(mergeTrades([], [...both].reverse(), [quietTrade(NOW)])), ["42:10", "42:9", "last"], "the board's own has no place to compare");
  const newest = both.find(({ id }) => id.startsWith("42:10"))!;
  assert.equal(landedAfter(newest, { id: "42:9:0:0", atMs: NOW }), true);
  assert.equal(landedAfter(newest, { id: "42:10:0:0", atMs: NOW }), false, "the same trade");
  assert.equal(landedAfter(newest, { id: "41:3:0:0", atMs: NOW - 30_000 }), true);
  assert.equal(landedAfter(newest, { id: "43:1:0:0", atMs: NOW + 1 }), false);
});

test("no trader is named while the device's names are off, and a wallet stays a wallet", () => {
  const off = { ...nobody, naming: false };
  const [named] = read([event({ actor: { type: "account", callsign: "mooncat", avatar_url: null } as never })]);
  assert.equal(tradeLine(named!, nobody, AT, shows).who!.name, "mooncat");
  const row = tradeLine(named!, off, AT, shows);
  assert.deepEqual([row.who, row.label.includes("mooncat")], [null, false]);
  assert.equal(tradeLine(read([event()])[0]!, off, AT, shows).who!.href, `/wallet/${WALLET}`);
});

test("a presale claim and a coin Home does not list are left out", () => {
  assert.deepEqual(read([event({ kind: "presale_claim" as never })]), []);
});

test("a name the server's list brought lapses as one on the tape does, so a trader who went private is not named again", () => {
  const account = { type: "account", callsign: "mooncat", avatar_url: null } as never;
  const [named] = read([event({ actor: account })]);
  const nameAt = (trade: LiveTrade, nowMs: number, names = nobody) => tradeLine(trade, names, { nowMs, namedAtMs: nameLapses([trade], nowMs).last }, shows).who?.name ?? null;
  assert.deepEqual(nameLapses([named!, landed()], NOW), { last: 0, next: NOW + ANSWER_TTL_MS });
  assert.deepEqual(nameLapses([named!], NOW + ANSWER_TTL_MS), { last: NOW + ANSWER_TTL_MS, next: null });
  assert.deepEqual([nameAt(named!, NOW + ANSWER_TTL_MS - 1), nameAt(named!, NOW + ANSWER_TTL_MS)], ["mooncat", null], "also after names are switched off and on");
  const tape = { ...nobody, trades: new Map([["100:4:0:0", { callsign: "mooncat", avatar: null, tone: "blue" as never }]]) };
  assert.equal(nameAt(named!, NOW + ANSWER_TTL_MS, tape), "mooncat", "the tape has asked since");
  // The reader holds the row, and the list was read again after its trader went private.
  const [now] = readTrades({ events: [event()], saidAtMs: NOW + 50_000, more: false }, { events: [tapeEvent("45000.00")], saidAtMs: NOW, more: false, followed: true });
  assert.deepEqual([now!.account, now!.followed, now!.capUsd], [undefined, undefined, 45_000], "of two answers the later one says who, and Following does not list them");
  assert.equal(nameAt(heldTrades([named!], [now!])[0]!, NOW + 50_000), "0x77…7777");
  const rows = [named!];
  assert.equal(heldTrades(rows, []), rows, "a row the page no longer knows stays until the reader leaves");
});

test("a trade the server said is nobody's is not named by an older answer, whichever read that came from", () => {
  const cursor = "100:4:0:0";
  const person = { callsign: "mooncat", avatar: null, tone: "blue" as never };
  const named = { ...nobody, trades: new Map([[cursor, person]]) };
  const whoIn = (trades: readonly LiveTrade[], names = named) => withoutNobody(trades, names).map((trade) => tradeLine(trade, names, AT, shows).who?.name);
  const [anonymous] = read([event()]);
  assert.deepEqual(whoIn([anonymous!]), ["0x77…7777"], "the tape's name is from before");
  const kept = settleTrades([landed({ position: cursor })], [anonymous!]);
  assert.deepEqual(whoIn(mergeTrades([], kept, [])), ["0x77…7777"], "also once the trade has left the server's page");
  // The other way round: the list named its trader, and the tape has asked since.
  const [public_] = read([event({ actor: { type: "account", callsign: "mooncat", avatar_url: null } as never })]);
  const since = { ...nobody, nobody: new Set([cursor]) };
  assert.deepEqual([whoIn([public_!], nobody), whoIn([public_!], since)], [["mooncat"], [undefined]]);
  assert.deepEqual(followedTrades(withoutNobody([{ ...public_!, followed: true }], since), { people: new Set(["mooncat"]), coins: new Set() }), [], "nor is it listed as theirs");
});

test("the server's figures of a trade stay when it leaves the server's page", () => {
  const guess = landed({ fills: new Map([[earlyFill("100:4:0:0"), { usd: 32, quote: null }]]) });
  const answer = read([event({ market_cap_usd: "27600" })]);
  const [after] = mergeTrades([], settleTrades([guess], answer), []);
  assert.deepEqual([amountOf(after!), after!.capUsd], ["$30", 27_600], "not the first estimate again");
  assert.deepEqual(landTrade([after!], guess), [after!], "nor when the estimate is heard late");
  const rows = [guess];
  assert.equal(settleTrades(rows, []), rows);
});

test("the server's row replaces the same trade that landed", () => {
  const answer = read([event({ activity_id: "100:4:1:0", actor: { type: "account", callsign: "mooncat", avatar_url: null } as never })]);
  const trades = mergeTrades(answer, [landed()], []);
  assert.equal(trades.length, 1);
  assert.deepEqual([trades[0]!.account?.callsign, trades[0]!.wallet], ["mooncat", WALLET]);
});

test("a trade made before its trader went public stays a wallet, also for the people who follow them now", () => {
  const person = { callsign: "mooncat", avatar: null, tone: "blue" as never };
  const names = { trades: new Map(), naming: true };
  const [early] = read([event()]);
  assert.equal(tradeLine(early!, names, AT, shows).who!.href, `/wallet/${WALLET}`);
  assert.equal(tradeLine(landed({ position: "100:4:0:0" }), names, AT, shows).who!.href, `/wallet/${WALLET}`, "nor before the server has answered");
  assert.equal(tradeLine(landed({ position: "100:4:0:0" }), { ...names, trades: new Map([["100:4:0:0", person]]) }, AT, shows).who!.name, "mooncat");
  const following = (answer: readonly LiveTrade[]) => followedTrades(mergeTrades(answer, [landed()], []), { people: new Set(["mooncat"]), coins: new Set() });
  assert.deepEqual(following([early!]), [], "Following would say whose it is");
  assert.deepEqual(following([]), [], "also once the trade has left the server's page, or before it is there");
});

test("a quiet coin's last trade is listed until a newer one of that coin is known", () => {
  const other = `0x${"b".repeat(64)}::halo::HALO`;
  const board = boardTrades([quiet(TYPE, NOW - 5_000_000), quiet(other, NOW - 9_000_000)]);
  assert.deepEqual(mergeTrades([], [landed()], board).map(({ atMs }) => atMs), [NOW, NOW - 9_000_000]);
  assert.equal(tradeLine(board[1]!, nobody, AT, shows).who, null);
});

test("a later report of a landed trade adds only its trader, and the list keeps the newest", () => {
  const first = landTrade([], landed({ wallet: undefined }));
  const named = landTrade(first, landed({ atMs: NOW + 900 }));
  assert.deepEqual([named.length, named[0]!.wallet, named[0]!.atMs], [1, WALLET, NOW]);
  assert.equal(landTrade(named, landed()), named, "the same report changes nothing");
  let many: readonly LiveTrade[] = [];
  for (let i = 0; i <= LIVE_KEPT; i++) many = landTrade(many, landed({ id: String(i) }));
  assert.deepEqual([many.length, many[0]!.id], [LIVE_KEPT, String(LIVE_KEPT)]);
});

test("parts of a trade that lands add up, each once, and the indexer's rows stand for what the ticker said", () => {
  const ticker = (id: string, usd: number) => landed({ fills: new Map([[tickerFill(id), { usd, quote: null }]]) });
  const total = (reports: readonly LiveTrade[]) => amountOf(reports.reduce<readonly LiveTrade[]>(landTrade, [])[0]!);
  const part = landed({ fills: fills(12, "100:4:1:0") });
  assert.equal(total([landed(), landed(), part, part]), "$42");
  assert.equal(total([ticker("100:4", 42), landed(), part]), "$42");
  assert.equal(total([landed(), ticker("100:4", 42), part]), "$42");
  assert.equal(total([ticker("a", 30), ticker("b", 12), ticker("a", 30)]), "$42");
  assert.equal(total([ticker("a", 32), ticker("a", 19)]), "$19", "the ticker corrected its own trade");
  assert.equal(total([landed({ fills: fills(null) }), landed()]), "$30", "a report with the dollars fills them in");
});

test("a trade the server's page stops in the middle of keeps every part that was known", () => {
  const first = event();
  const last = event({ activity_id: "100:4:1:0", quote: { ...event().quote!, usd: "12.00" } });
  const newer = event({ activity_id: "101:1:0:0" });
  const whole = read([last, first]);
  const cut = read([newer, last], true);
  const shown = (answer: readonly LiveTrade[], landing: readonly LiveTrade[]) => mergeTrades(answer, landing, []).filter(({ id }) => id === whole[0]!.id).map(amountOf);
  assert.deepEqual(shown(keepParts(whole, cut), []), ["$42"], "from the answer before");
  assert.deepEqual(shown(keepParts(keepParts(whole, cut), cut), []), ["$42"], "and again from the one after it");
  const both = [landed(), landed({ fills: fills(12, "100:4:1:0") })].reduce<readonly LiveTrade[]>(landTrade, []);
  assert.deepEqual(shown(cut, both), ["$42"], "from what landed");
  assert.deepEqual(shown(cut, [landed({ fills: new Map([[tickerFill("100:4"), { usd: 42, quote: null }]]) })]), ["$42"], "from the ticker, which had the whole of it");
  assert.deepEqual(shown(cut, []), [], "with nothing else to go by, no amount is better than a wrong one");
  assert.deepEqual(shown(whole, both), ["$42"], "a whole answer counts each part once");
  assert.deepEqual(readTrades({ events: [newer, last], saidAtMs: NOW, more: true }, { events: [last, first], saidAtMs: NOW, more: false }).map(amountOf), ["$30", "$42"], "another page has the rest");
});

test("a part seen before its checkpoint gives way whole to its own row, and only to that", () => {
  const cursor = "100:4:0:0";
  const other = "100:4:1:0";
  const early = (key: string, usd: number, atoms: string) => landed({ fills: new Map([[earlyFill(key), { usd, quote: sui(atoms) }]]) });
  const row = (key: string, usd: number | null, atoms: string) => landed({ fills: new Map([[key, { usd, quote: sui(atoms) }]]) });
  const after = (...reports: readonly LiveTrade[]) => reports.reduce(landTrade, []).map(amountOf);
  const guess = early(cursor, 32, "10000000000");
  assert.deepEqual(after(guess), ["$32"]);
  assert.deepEqual(after(guess, row(cursor, 19.2, "6000000000")), ["$19.20"]);
  assert.deepEqual(after(guess, row(cursor, null, "6000000000")), ["6 SUI"], "never the new amount at the old dollars");
  assert.deepEqual(after(row(cursor, 19.2, "6000000000"), guess), ["$19.20"], "it doesn't come back");
  assert.deepEqual(after(guess, early(other, 8, "2500000000"), row(cursor, 19.2, "6000000000")), ["$27.20"], "the other part still waits for its own");
  const list = (...events: readonly ReadEvent[]) => mergeTrades(read(events), [guess], []).map(amountOf);
  assert.deepEqual(list(event()), ["$30"], "the server's row replaces it too");
  assert.deepEqual(list(event({ activity_id: other })), ["$30"], "and a whole answer without that part says it never landed");
});

test("Following keeps trades by the people you follow, and of the coins you follow", () => {
  const person = { callsign: "rho", avatar: null, tone: "blue" as never };
  const trades = [landed({ id: "wallet" }), landed({ id: "account", wallet: undefined, account: { ...person, saidAtMs: NOW } }), landed({ id: "stranger", wallet: `0x${"9".repeat(64)}` })];
  const people = new Set(["rho"]);
  assert.deepEqual(followedTrades(trades, { people, coins: new Set() }).map(({ id }) => id), ["account"], "a wallet alone never says whose a trade is");
  const nobodyYet = { people: new Set<string>(), coins: new Set<string>() };
  const capped = [tapeEvent("45000.00")];
  assert.equal(followedTrades(readTrades({ events: capped, saidAtMs: NOW, more: false, followed: true }), nobodyYet).length, 1, "the viewer's own Following read does");
  const everyone = read(capped);
  assert.equal(followedTrades(everyone, nobodyYet).length, 0, "everyone's feed doesn't, also when it brings the market cap");
  assert.equal(everyone[0]!.capUsd, 45_000);
  assert.equal(followedTrades(trades, { people: new Set(), coins: new Set([TYPE]) }).length, 3);
});

test("a row says who, what and at which market cap, and hides the amount of the viewer's own trade", () => {
  const row = tradeLine(landed({ atMs: NOW - 120_000, capUsd: 27_600 }), nobody, AT, shows);
  assert.equal(row.label, `${row.who!.name} bought $30 of MOON at $27.6K market cap, 2m ago`);
  assert.equal(tradeLine(landed(), nobody, AT, (who) => who === WALLET).amount, null);
  assert.equal(amountOf(landed({ fills: fills(null) })), "10 SUI", "no dollar price: what was paid");
});
