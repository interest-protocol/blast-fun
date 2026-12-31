import assert from "node:assert/strict";
import test from "node:test";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { claimTotal, crowdBuy, crowdToDo, dayOf, devSales, itemsOf, moveSince, personItem, personWeek, saleToDo, signalItems, signalPeople, signalRow, signalWords, steady, uniqueItems, type SignalFacts, type SignalItem } from "./signals-model.ts";
import { NO_VALUE } from "@blast/core/lib/format.ts";
import { BUSY, COINS, DAY, EMPTY, HOUR, NOW, account, note, sale, trade } from "./signals.example-data.ts";

const FACTS: SignalFacts = { now: NOW, priceOf: () => null, curveOf: () => null, heldOf: () => null, person: null, hidden: false };
const items = signalItems(BUSY);
const find = (key: string) => items.find(item => item.key.startsWith(key))!;
const row = (key: string, facts: Partial<SignalFacts> = {}) => signalRow(find(key), { ...FACTS, ...facts });

test("many buys of one coin make one line with the right total", () => {
  const ferro = row(`buy:${COINS.FERRO.coin_key}`);
  assert.deepEqual([ferro.name, ferro.value, ferro.sub], ["FERRO", "$1,240", "Mira +2 · 6 buys · 2h"]);
  assert.equal(items.filter(item => item.key.startsWith(`buy:${COINS.FERRO.coin_key}`)).length, 1);
});

test("a person's row carries only their share, never the group's total", () => {
  const mine = personItem(find(`buy:${COINS.FERRO.coin_key}`), "cussy")!;
  const shown = signalRow(mine, { ...FACTS, person: "cussy" });
  assert.deepEqual([shown.value, shown.sub, shown.isNew], ["$180", "2 buys · 4h", false]);
  assert.equal(personItem(find(`buy:${COINS.BRRR.coin_key}`), "cussy"), null);
  assert.deepEqual(personWeek(items, "cussy", NOW), { bought: "$240", sold: "$0", coins: 4 });
});

test("a trade without a price leaves its figures empty and makes a week's total a floor", () => {
  const unknown = signalItems({ ...EMPTY, trades: [trade("buy", COINS.FERRO, [{ who: "mira", usd: null, price: null }]), trade("buy", COINS.PUFF, [{ who: "mira", usd: "5" }])] });
  const shown = signalRow(unknown[0]!, { ...FACTS, priceOf: () => "0.002" });
  assert.deepEqual([shown.value, shown.note], ["", ""]);
  assert.equal(signalRow(find(`buy:${COINS.FERRO.coin_key}`), { ...FACTS, priceOf: () => null }).note, NO_VALUE, "the move since keeps its place until the coin's price is there");
  assert.equal(personWeek(unknown, "mira", NOW).bought, "$5+");
  const large = signalItems({ ...EMPTY, trades: [trade("buy", COINS.FERRO, [{ who: "mira", usd: null, price: null }]), trade("buy", COINS.PUFF, [{ who: "mira", usd: "100600" }])] });
  assert.equal(personWeek(large, "mira", NOW).bought, "$100K+", "a floor never rounds up past what is known");
});

test("the move since is the live price against the average they paid; no price, no figure", () => {
  assert.deepEqual(moveSince("0.00138", "0.001"), { text: "+38%", tone: "up" });
  assert.deepEqual(moveSince("0.00079", "0.001"), { text: "−21%", tone: "down" });
  assert.deepEqual(moveSince("0.00104", "0.001"), { text: "+4%", tone: "up" });
  assert.deepEqual(moveSince("0.05", "0.001"), { text: "+4900%", tone: "up" });
  assert.deepEqual(moveSince("14", "0.001"), { text: "+1.4M%", tone: "up" });
  assert.deepEqual(moveSince("0.001", "0.001"), { text: "0%", tone: null });
  for (const [price, base] of [[null, "0.001"], ["0.001", null], ["0", "0.001"], ["0.001", "0"]] as const) assert.equal(moveSince(price, base).text, "");
});

test("rows that arrive later wait; the ones on screen keep their place, take new figures and stay new", () => {
  const opened = [find(`buy:${COINS.FERRO.coin_key}`), find(`buy:${COINS.CUSTARD.coin_key}`)];
  const { trade: custard, ...was } = opened[1] as Extract<SignalItem, { trade: unknown }>;
  const grown: SignalItem = { ...was, trade: { ...custard, trades: 5, last_ms: NOW }, at: NOW, isNew: false };
  const arrived = { ...opened[0]!, key: "buy:late:0" };
  const { rows, waiting } = steady<SignalItem>(opened, [arrived, grown]);
  assert.deepEqual(rows.map(({ key, at, isNew }) => [key, at, isNew]), [[opened[0]!.key, opened[0]!.at, true], [grown.key, was.at, true]]);
  assert.equal(signalRow(rows[1]!, FACTS).sub, "Cussy · 5 buys · just now");
  assert.deepEqual(waiting.map(({ key }) => key), ["buy:late:0"]);
});

test("a person's rows stand by when they did it, and their part of a row already here waits like any other", () => {
  const twoDays = 48 * HOUR;
  const first = signalItems({ ...EMPTY, trades: [
    trade("buy", COINS.FERRO, [{ who: "mira", usd: "5", ago: HOUR }, { who: "cussy", usd: "5", ago: twoDays }]), trade("buy", COINS.PUFF, [{ who: "cussy", usd: "5", ago: 3 * HOUR }]),
  ] });
  assert.deepEqual(itemsOf(first, "cussy").map(({ key }) => key.slice(4, 8)), [COINS.PUFF, COINS.FERRO].map(({ coin_key }) => coin_key.slice(0, 4)));
  const later = signalItems({ ...EMPTY, trades: [trade("buy", COINS.PUFF, [{ who: "cussy", usd: "5", ago: 3 * HOUR }, { who: "mira", usd: "5", ago: 0, isNew: true }])] });
  const mira = steady(itemsOf(first, "mira"), itemsOf(later, "mira"));
  assert.deepEqual([mira.rows.length, mira.waiting.length], [1, 1]);
  assert.equal(steady(first, later).waiting.length, 0);
});

test("a dev's sale names the dev and what the reader holds", () => {
  const nova = row(`sell:${COINS.NOVA.coin_key}`, { heldOf: () => "$84" });
  assert.deepEqual([nova.role, nova.sub, nova.value], ["Dev", "You hold $84 · 12m", "$900"]);
  assert.equal(row(`sell:${COINS.NOVA.coin_key}`).sub, "12m");
});

test("bonding shows the curve now: its fill, what is left, who is in, or where it trades", () => {
  const puff = row(`bonding:${COINS.PUFF.coin_key}`);
  assert.deepEqual([puff.value, puff.note, puff.sub, puff.ring], ["94%", "312 SUI to go", "Mira, Cussy are in", 94.12]);
  assert.equal(row(`bonding:${COINS.PUFF.coin_key}`, { curveOf: () => ({ progress_bps: 9_800, quote_remaining: "100000000000" }) }).note, "100 SUI to go");
  const launched = row(`bonding:${COINS.QUANTUM.coin_key}`);
  assert.deepEqual([launched.sub, launched.faces.length], ["Jose launched it · 1h", 1]);
  const bonded = row(`bonding:${COINS.JOEY.coin_key}`);
  assert.deepEqual([bonded.value, bonded.note, bonded.ring], ["Graduated", "Now trading on Bluefin", null]);
});

test("a presale shows its clock and how full it is", () => {
  const rows = items.filter(item => item.group === "presales").map(item => signalRow(item, FACTS));
  assert.deepEqual(rows.map(({ name, value, note: what, sub }) => [name, value, what, sub]), [
    ["MOON", "42m", "Opens", "Kai"], ["GLINT", "3h", "Closes", "82% full"], ["NOGAS", "Ended", "Claim ready", "Your NOGAS are ready"],
  ]);
});

test("your own rows, an alert and other moves say what happened", () => {
  assert.deepEqual([row("note:73").name, row("note:73").sub], ["Invite share paid", "Invites · 2d"]);
  const [share] = signalItems({ ...EMPTY, payouts: [note(4, { kind: "funded", title: "We contributed your share", sub: "1.74 USDC", href: "/invites" })] });
  assert.deepEqual([signalRow(share!, FACTS).value, signalRow(share!, { ...FACTS, hidden: true }).value, row("note:73").value], ["1.74 USDC", HIDDEN_AMOUNT, ""]);
  assert.deepEqual([row("note:72").name, row("note:72").sub, row("note:72").value], ["FERRO", "Mira locked 1.2M FERRO in vesting", "7h"]);
  const alert = signalItems({ ...EMPTY, payouts: [note(5, { title: "Market cap above $100K", sub: "Alert", coin: COINS.FERRO })] })[0]!;
  assert.deepEqual([signalRow(alert, FACTS).name, signalRow(alert, FACTS).sub], ["Market cap above $100K", "FERRO · Alert · 1h"]);
});

test("hidden amounts are the reader's own, on every row that has them", () => {
  const hidden = { ...FACTS, hidden: true };
  const paid: SignalItem = { group: "you", key: "paid", at: NOW, isNew: false, own: { mark: { key: "c", coinType: null, symbol: "CUSTARD", icon: null }, title: "You got paid", line: "Holder rewards", value: "+$3.20", note: "1 SUI", tone: "up", href: "/" } };
  assert.deepEqual([signalRow(paid, FACTS).value, signalRow(paid, hidden).value, signalRow(paid, hidden).note], ["+$3.20", HIDDEN_AMOUNT, ""]);
  const refund = note(6, { kind: "claim", title: "PUFF was cancelled", sub: "Your $250 refund is ready", presale: sale(9, "Puff", "PUFF") });
  const [ended] = signalItems({ ...EMPTY, presales: [{ note: refund, new: false, phase: "cancelled", start_ms: null, end_ms: null, filled_bps: null, people: [] }] });
  assert.match(signalRow(ended!, FACTS).sub, /\$250/);
  assert.equal(signalRow(ended!, hidden).sub, "1h");
});

test("people come once each, the latest first, and search finds a coin, its name or a person", () => {
  const names = signalPeople(items).map(({ callsign }) => callsign);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names.slice(0, 3), ["mira", "cussy", "kai"]);
  const words = signalWords(find(`buy:${COINS.CUSTARD.coin_key}`));
  for (const word of ["CUSTARD", "Custard", "cussy", COINS.CUSTARD.coin_type]) assert.ok(words.includes(word));
});

test("an older page adds rows of its own and never repeats a coin's state", () => {
  const all = uniqueItems([...items, ...signalItems({ ...BUSY, trades: [trade("buy", COINS.FERRO, [{ who: "mira", usd: "7", ago: 9 * DAY }])] }, 1)]);
  assert.equal(all.length, items.length + 1);
  assert.equal(signalRow(all.at(-1)!, FACTS).value, "$7");
});

test("do now counts only today, and only the people it is about", () => {
  assert.deepEqual(devSales(items, NOW).map(({ coin }) => coin.symbol), ["NOVA"]);
  assert.deepEqual(devSales(items, NOW + DAY), []);
  // What the others on the row sold is not the launcher's, and neither is last week's sale today's.
  const moved = signalItems({ ...EMPTY, trades: [trade("sell", COINS.PUFF, [{ who: null, role: "launcher", usd: "1264565.4" }, { who: "mira", usd: "30" }, { who: "kai", role: "dev", usd: "9", ago: 4 * DAY }])] });
  assert.equal(saleToDo(devSales(moved, NOW)[0]!, "$84", null).name, "Launcher sold $1.26M");
  const ferro = crowdBuy(items, NOW)!;
  assert.deepEqual([crowdToDo(ferro, null, NOW).name, crowdToDo(ferro, null, NOW).detail], ["3 people bought", "$1,240 · 4h"]);
  const buyers = [{ who: "mira", usd: "5" }, { who: "kai", usd: "5" }];
  const buys = (third: Parameters<typeof trade>[2][number]) => signalItems({ ...EMPTY, trades: [trade("buy", COINS.PUFF, [...buyers, third])] });
  assert.equal(crowdBuy(buys({ who: null, role: "dev", usd: "5" }), NOW), null);
  assert.equal(crowdBuy(buys({ who: "cussy", usd: "5", ago: 4 * DAY }), NOW), null);
  // Its dev is selling: never something to buy.
  assert.equal(crowdBuy([...buys({ who: "cussy", usd: "5" }), ...moved], NOW), null);
});

test("claims add up to a floor when one has no price", () => {
  const claim = { key: "a", isNew: false, mark: { key: "a", coinType: null, symbol: "A", icon: null }, name: "", detail: "", usd: 41, href: "/", act: { kind: "open" } } as const;
  assert.equal(claimTotal([claim, { ...claim, usd: 26 }]), "$67");
  assert.equal(claimTotal([claim, { ...claim, usd: null, floor: true }]), "$41+");
  assert.equal(claimTotal([{ ...claim, usd: null }]), "");
});

test("days follow the reader's calendar", () => {
  assert.equal(dayOf(NOW - HOUR, NOW), "Today");
  assert.equal(dayOf(NOW - DAY, NOW), "This week");
  assert.equal(dayOf(NOW - 8 * DAY, NOW), "Older");
  assert.equal(account("mira").display_name, "Mira");
});
