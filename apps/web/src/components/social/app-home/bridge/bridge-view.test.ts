import assert from "node:assert/strict";
import test from "node:test";

import { BRIDGE_CHAINS } from "../../bridge/bridge-config.ts";
import { chainTiles, etaShort, formStep, matchTokens, pickStep, PICK_ROWS, plainLine, recentRow, routeName, statusStep, walletsStep, type FormInputs, type StatusInputs } from "./bridge-view.ts";

test("chain tiles show seven, keep the picked chain in view, and expand to all", () => {
  const tiles = (current: (typeof BRIDGE_CHAINS)[number], expanded: boolean) => {
    const shown = chainTiles(current, expanded);
    assert.ok(shown?.more);
    return { ...shown, more: shown.more };
  };
  const first = tiles(BRIDGE_CHAINS[0], false);
  assert.equal(first.options.length, 7);
  assert.equal(first.more.label, `+${BRIDGE_CHAINS.length - 7} chains`);
  const last = BRIDGE_CHAINS[BRIDGE_CHAINS.length - 1];
  const folded = tiles(last, false);
  assert.equal(folded.options.length, 7);
  assert.equal(folded.options[6]?.key, last);
  assert.equal(folded.options[6]?.on, true);
  const all = tiles(last, true);
  assert.equal(all.options.length, BRIDGE_CHAINS.length);
  assert.equal(all.more.label, "Less");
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

  const none = pickStep({ title: "From", chain: "base", chains: { expanded: false }, query: "zzz", tokens, current: "usdc", held: "" });
  assert.equal(none.rows.length, 0);
  assert.equal(none.none, "No coin matches on Base. Try the ticker.");

  const many = Array.from({ length: PICK_ROWS + 10 }, (_, i) => ({ key: `t${i}`, symbol: `T${i}`, logo: null }));
  const capped = pickStep({ title: "From", chain: "base", chains: { expanded: false }, query: "", tokens: many, current: "t0", held: "450 T0" });
  assert.equal(capped.rows.length, PICK_ROWS);
  assert.equal(capped.rows[0]?.amount, "450 T0");
  assert.equal(capped.rows[1]?.amount, "");

  const sui = pickStep({ title: "To", chain: "sui", chains: null, query: "", tokens, current: "native", held: "" });
  assert.equal(sui.chains, null);
  assert.equal(sui.search, null);
});

test("source wallets list the connected ones, then the other-wallet row", () => {
  const empty = walletsStep("base", true, [], false);
  assert.deepEqual(empty.rows.map((r) => r.name), ["Wallets"]);
  const listed = walletsStep("base", true, [{ id: "a", name: "MetaMask", address: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F", current: false }], true);
  assert.deepEqual(listed.rows.map((r) => [r.name, r.sub, r.busy]), [["MetaMask", "0x71C7…976F", false], ["Other wallet", "Opening", true]]);
});

test("recent rows read as the board's states", () => {
  const base = { hash: "h", chain: "base", outbound: false, sent: "100 USDC", got: null } as const;
  assert.deepEqual([recentRow({ ...base, state: "pending" }).text, recentRow({ ...base, state: "pending" }).state], ["On the way", "move"]);
  assert.equal(recentRow({ ...base, state: "done", got: "99.8 USDC" }).text, "+99.8 USDC");
  assert.equal(recentRow({ ...base, state: "refunded" }).state, "refund");
  assert.equal(recentRow({ ...base, outbound: true, state: "failed" }).route, "Sui → Base");
});

test("status moves with the clock, then lands with a receipt or a refund", () => {
  const input: StatusInputs = {
    hash: "h", chain: "base", outbound: false, sent: "100 USDC", state: "pending", got: null, seenOnSource: true,
    startedAt: 0, arrivedAt: null, etaSeconds: 40, fee: "0.20 USDC", estimate: "99.8 USDC", href: "https://explorer.mayan.finance/tx/h", now: 10_000,
    refundedTo: "as USDC to Blast",
  };
  const moving = statusStep(input);
  assert.equal(moving.state, "move");
  assert.equal(moving.progress, 0.25);
  assert.equal(moving.sub, "≈ 99.8 USDC · 0:30 left");
  assert.equal(statusStep({ ...input, now: 120_000 }).progress, 0.95);

  const done = statusStep({ ...input, state: "done", got: "99.81 USDC", arrivedAt: 125_000 });
  assert.equal(done.title, "Arrived");
  assert.deepEqual(done.receipt, { sent: "100 USDC on Base", got: "99.81 USDC on Sui", fee: "0.20 USDC", took: "2:05" });

  const refunded = statusStep({ ...input, state: "refunded" });
  assert.equal(refunded.title, "Refunded");
  assert.equal(refunded.receipt, null);
  // An MCTP refund pays USDC, not the 100 USDC or ETH sent: the line names where it went, not the sent amount.
  assert.equal(refunded.sub, "Back as USDC to Blast");
});

test("the form shows the quote, route and USD only where the quote states them", () => {
  const input: FormInputs = {
    into: true, chain: "base", pay: { symbol: "USDC", logo: null, chain: "base" }, get: { symbol: "USDC", logo: null, chain: "sui" },
    amount: "100", balance: "450", max: true, invalid: false, payUsd: null, out: "99.8", outUsd: 99.8, quoting: false,
    wallet: { name: "MetaMask", address: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F" }, route: { type: "SWIFT", eta: 35 },
    line: { text: "", err: false }, action: { label: "Bridge 100 USDC", off: false, busy: false }, locked: false, flipOff: false,
    details: null, detailsOpen: false, recent: [],
  };
  const step = formStep(input);
  assert.equal(step.pay.usd, "");
  assert.equal(step.get.usd, "≈ $99.80");
  assert.equal(step.pay.wallet, "MetaMask · 0x71C7…976F");
  assert.deepEqual(step.route, { name: "Fast", eta: "~35s" });
  assert.equal(formStep({ ...input, quoting: true }).get.amount, "…");
  assert.equal(formStep({ ...input, into: false }).get.wallet, "MetaMask · 0x71C7…976F");
});

test("small words: eta, route kind and plain error lines", () => {
  assert.equal(etaShort(null), "");
  assert.equal(etaShort(0.2), "~1s");
  assert.equal(etaShort(130), "~2m");
  assert.equal(routeName("MCTP"), "Standard");
  assert.equal(routeName("SWIFT"), "Fast");
  assert.equal(plainLine("Mayan is busy. Code: 503."), "Mayan is busy.");
});
