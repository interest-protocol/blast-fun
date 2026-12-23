import assert from "node:assert/strict";
import test from "node:test";

import { shortBridgeAmount } from "#web/components/blast-ui/blocks/home/bridge/bridge-amount.ts";
import { BRIDGE_CHAINS } from "../../bridge/bridge-config.ts";
import { CHAINS } from "../../bridge/bridge-model.ts";
import { bridgeTimeline, chainTiles, etaShort, formStep, matchTokens, openingToken, pickStep, PICK_ROWS, recentRow, routeName, statusStep, type FormInputs, type StatusInputs } from "./bridge-view.ts";

test("chain tiles show every supported chain with its logo and current selection", () => {
  const tiles = chainTiles("hyperevm");
  assert.deepEqual(tiles?.options.map(({ key }) => key), [...BRIDGE_CHAINS]);
  assert.deepEqual(tiles?.options.filter(({ on }) => on).map(({ key }) => key), ["hyperevm"]);
  assert.equal(tiles?.options.find(({ key }) => key === "avalanche")?.logo, "/blast-ui/chains/avalanche.svg");
});

test("the coin picker matches ticker, name and contract, and caps its rows", () => {
  const tokens = [
    { key: "native", symbol: "ETH", name: "Ether", logo: null, native: true },
    { key: "usdc", symbol: "USDC", name: "USD Coin", logo: null, address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  ];
  assert.deepEqual(matchTokens(tokens, "eth", "base").map((t) => t.key), ["native"]);
  assert.deepEqual(matchTokens(tokens, "usd coin", "base").map((t) => t.key), ["usdc"]);
  assert.deepEqual(matchTokens(tokens, "0x833589FCD6EDB6E08F4C7C32D4F71B54BDA02913", "base").map((t) => t.key), ["usdc"]);
  assert.deepEqual(matchTokens(tokens, "  ", "base").length, 2);

  const none = pickStep({ title: "From", chain: "base", chains: true, query: "zzz", tokens, current: "usdc", held: "" });
  assert.equal(none.rows.length, 0);
  assert.equal(none.none, "No coin matches on Base. Try the ticker.");

  const many = Array.from({ length: PICK_ROWS + 10 }, (_, i) => ({ key: `t${i}`, symbol: `T${i}`, logo: null }));
  const capped = pickStep({ title: "From", chain: "base", chains: true, query: "", tokens: many, current: "t0", held: "450 T0" });
  assert.equal(capped.rows.length, PICK_ROWS);
  assert.equal(capped.rows[0]?.amount, "450 T0");
  assert.equal(capped.rows[1]?.amount, "");

  const sui = pickStep({ title: "To", chain: "sui", chains: false, query: "", tokens, current: "native", held: "" });
  assert.equal(sui.chains, null);
  assert.equal(sui.search, null);
});

test("recent rows read as the board's states", () => {
  const base = { hash: "h", chain: "base", outbound: false, sent: "100 USDC", got: null } as const;
  assert.deepEqual([recentRow({ ...base, state: "pending" }).text, recentRow({ ...base, state: "pending" }).state], ["On the way", "move"]);
  assert.equal(recentRow({ ...base, state: "done", got: "99.8 USDC" }).text, "+99.8 USDC");
  assert.equal(recentRow({ ...base, state: "refunded" }).state, "refund");
  assert.equal(recentRow({ ...base, outbound: true, state: "failed" }).route, "Sui → Base");
  // Not read yet, or not readable: no claim that it is still on its way, to the eye or to a screen reader.
  const reading = recentRow({ ...base, state: "reading" });
  assert.deepEqual([reading.waiting, reading.state, reading.label], [true, "unknown", "Base to Sui, 100 USDC, not checked yet"]);
  const unread = recentRow({ ...base, state: "unread" });
  assert.deepEqual([unread.waiting, unread.state, unread.text], [false, "unknown", "Couldn’t check"]);
});

test("status moves with the clock, then lands with a receipt or a refund", () => {
  const input: StatusInputs = {
    hash: "h", chain: "base", outbound: false, sent: "100 USDC", state: "pending", got: null, seenOnSource: true,
    startedAt: 0, etaSeconds: 40, fee: "0.20 USDC", estimate: "99.8 USDC", href: "https://explorer.mayan.finance/tx/h", now: 10_000,
    refundedTo: "as USDC to Blast",
  };
  const moving = statusStep(input);
  assert.equal(moving.state, "move");
  assert.equal(moving.progress, 0.25);
  assert.equal(moving.sub, "Bridging · ~0:30 left");
  assert.deepEqual(moving.receipt, { fee: "0.20 USDC", took: "" }, "the fee does not land with the arrival");
  assert.equal(moving.route?.got, "≈ 99.8 USDC");
  assert.equal(statusStep({ ...input, now: 120_000 }).progress, 0.95);

  const done = statusStep({ ...input, state: "done", got: "99.81 USDC", durationSeconds: 125 });
  assert.equal(done.title, "Arrived");
  assert.equal(done.route?.sent, "100 USDC");
  assert.equal(done.route?.got, "99.81 USDC");
  assert.equal(done.route?.fromLogo, "/blast-ui/chains/base.svg");
  assert.equal(statusStep({ ...input, outbound: true }).route?.toLogo, done.route?.fromLogo);
  assert.deepEqual(done.receipt, { fee: "0.20 USDC", took: "2:05" });

  const missing = statusStep({ ...input, state: "done" });
  assert.equal(missing.route?.got, "Amount pending");
  assert.doesNotMatch(JSON.stringify(missing), /99\.8/);

  const refunded = statusStep({ ...input, state: "refunded" });
  assert.equal(refunded.title, "Refunded");
  // Neither ending claims the estimated fee, and neither takes its line away: the button under it stays.
  for (const state of ["refunded", "failed"] as const) {
    assert.deepEqual(statusStep({ ...input, state }).receipt, { fee: "—", took: "" });
    assert.deepEqual(statusStep({ ...input, state, fee: null }).receipt, statusStep({ ...input, fee: null }).receipt);
  }
  // An MCTP refund pays USDC, not the 100 USDC or ETH sent: the line names where it went, not the sent amount.
  assert.equal(refunded.sub, "Back as USDC to Blast");

  const reading = statusStep({ ...input, state: "reading" });
  assert.deepEqual([reading.waiting, reading.progress, reading.route.got], [true, 0, "…"], "its title is a skeleton");
  const unread = statusStep({ ...input, state: "unread" });
  assert.deepEqual([unread.state, unread.title, unread.sub, unread.href], ["unknown", "Couldn’t check", "See it on Mayan", input.href]);
});

const QUOTED: FormInputs = {
  into: true, chain: "base", pay: { symbol: "USDC", logo: null, chain: "base" }, get: { symbol: "USDC", logo: null, chain: "sui" },
  amount: "100", typed: true, balance: "450", max: true, invalid: false, payUsd: null, out: "99.8", outUsd: 99.8, quoting: false, fees: true,
  wallet: { name: "MetaMask", address: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F" }, route: { type: "FAST_MCTP", eta: 35 },
  line: { text: "", err: false }, action: { verb: "Bridge", onPress() {} }, locked: false, flipOff: false, coinsLocked: false,
  details: null, detailsOpen: false, recent: [],
};

test("the room for a rate opens on the first amount, never on what loads or fails while the panel opens", () => {
  const empty: FormInputs = { ...QUOTED, amount: "", typed: false, out: null, outUsd: null, route: null };
  // The account, a remembered wallet and its balance land one by one while the panel opens.
  const failed = { line: { text: "Couldn’t load your balance.", err: true } };
  for (const landed of [{ wallet: null, balance: null }, { blast: `0x${"ab".repeat(32)}` }, { balance: null }, failed, {}]) assert.equal(formStep({ ...empty, ...landed }).bare, true);
  for (const change of [{ amount: "1" }, { typed: true }, { quoting: true }]) assert.equal(formStep({ ...empty, ...change }).bare, false);
});

test("the panel opens on USDC, or on the chain's own coin where it has none", () => {
  assert.equal(openingToken(CHAINS.base.tokens).symbol, "USDC");
  const native = CHAINS.base.tokens.filter((token) => token.native);
  assert.equal(openingToken(native), native[0]);
});

test("the form shows the quote, route and USD only where the quote states them", () => {
  const input = QUOTED;
  const step = formStep(input);
  assert.equal(step.pay.usd, "");
  assert.equal(step.get.usd, "≈ $99.80");
  assert.equal(step.pay.wallet, "MetaMask · 0x71C7…976F");
  assert.deepEqual(step.route, { name: "Mayan · Fast MCTP", eta: "~35s" });
  assert.equal(formStep({ ...input, quoting: true }).get.amount, "…");
  assert.equal(formStep({ ...input, into: false }).get.wallet, "MetaMask · 0x71C7…976F");
});

test("small words: eta, route kind and plain error lines", () => {
  assert.equal(etaShort(null), "");
  assert.equal(etaShort(0.2), "~1s");
  assert.equal(etaShort(130), "~2m");
  assert.equal(routeName("MCTP"), "Mayan · MCTP");
  assert.equal(routeName("BLINK"), "Mayan · Blink");
  assert.equal(routeName(null), "Mayan");
});

test("history merges both directions by time and keeps a local send until indexed", () => {
  const sent = { hash: "a", chain: "base", fromAmount: "1", fromSymbol: "ETH", toAmount: null, toSymbol: "SUI", state: "pending", at: "2026-12-21T18:29:06Z" } as const;
  const arrived = { ...sent, state: "done", toAmount: "1.8663518" } as const;
  const older = { ...sent, hash: "b", outbound: true, at: "2026-12-20T12:00:00Z" };
  assert.deepEqual(bridgeTimeline([older], [], [sent]), [sent, older]);
  assert.deepEqual(bridgeTimeline([older], [arrived], [sent]), [arrived, older]);
  assert.deepEqual(bridgeTimeline([arrived], [older], []), [arrived, older]);
  // Five at most, but never at the cost of one that is still followed.
  const newer = ["c", "d", "e", "f", "g"].map((hash) => ({ ...sent, hash, at: "2026-12-22T12:00:00Z" }));
  assert.deepEqual(bridgeTimeline([sent, older], newer, [], (row) => row === sent), [...newer, sent]);
});

test("compact values preserve whole digits and never round a spend up or a small value to zero", () => {
  assert.equal(shortBridgeAmount("2.416609529"), "2.4166");
  assert.equal(shortBridgeAmount("0.000903577524803643"), "0.00090357");
  assert.equal(shortBridgeAmount("0.000000000000000001"), "0.000000000000000001");
  assert.equal(shortBridgeAmount("12,345.9999"), "12,345");
  assert.equal(shortBridgeAmount("1.86702"), "1.867");
  assert.equal(shortBridgeAmount(""), "");
});
