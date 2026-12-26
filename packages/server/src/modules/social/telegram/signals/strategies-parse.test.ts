import assert from "node:assert/strict";
import test from "node:test";

import { parseStrategy } from "./strategies-parse.ts";

function plan(text: string) {
  const parsed = parseStrategy(text);
  assert.ok(parsed && "action" in parsed, text);
  return parsed;
}

test("conditional and fixed DCA preserve exact purchase amounts, cadence, cap and maximum slippage", () => {
  const action = { kind: "paperBuy", amount: "10", count: 6, intervalMinutes: 1, slippageBps: 100 };
  assert.deepEqual(
    plan("If CAT drops 10% in 5 minutes, buy 10 SUI every minute 6 times with 1% slippage"),
    {
      query: "CAT",
      condition: { kind: "drop", bps: 1000, minutes: 5 },
      action,
    },
  );
  assert.deepEqual(plan("Buy 1 SUI of $CAT every day 5 times with 0.01% max slippage"), {
    query: "CAT",
    condition: { kind: "timer" },
    action: { ...action, intervalMinutes: 1440, count: 5, amount: "1", slippageBps: 1 },
  });
  assert.deepEqual(
    plan("DCA .01 SUI in CAT every 2 hours for 100 buys with max slippage 10%").action,
    { ...action, intervalMinutes: 120, count: 100, amount: "0.01", slippageBps: 1000 },
  );
  for (const prompt of [
    "buy 1 SUI of CAT every day",
    "watch CAT",
    "/buy CAT 1",
    "sell 1 CAT",
    "quote 1 SUI of CAT",
  ]) {
    assert.equal(parseStrategy(prompt), null);
  }
});

test("buy and sell limits retain an exact SUI price per token as both trigger and fill boundary", () => {
  for (const [command, kind, condition] of [
    ["limit sell 10 CAT", "paperSell", "above"],
    ["limit buy 10 SUI of CAT", "paperBuy", "below"],
  ]) {
    const price = "0.000000000000000123";
    assert.deepEqual(plan(command + " at " + price + " SUI with .5% slippage"), {
      query: "CAT",
      condition: { kind: condition, price },
      action: {
        kind,
        amount: "10",
        slippageBps: 50,
        limitPrice: price,
        count: 1,
        intervalMinutes: 0,
      },
    });
  }
});

test("explicit exits require a token amount, a trigger, and a basis for a multiple", () => {
  const exit = (text: string) => {
    const { action, condition } = plan(text + " with 1% slippage");
    assert.deepEqual(action, {
      kind: "paperSell",
      amount: "10",
      slippageBps: 100,
      count: 1,
      intervalMinutes: 0,
    });
    return condition;
  };
  assert.deepEqual(exit("sell 10 CAT at 2x from .1 SUI"), { kind: "above", price: "0.2" });
  assert.deepEqual(exit("Take profit on 10 CAT at .2 SUI"), { kind: "above", price: "0.2" });
  assert.deepEqual(exit("Stop-loss sell 10 CAT at .01 SUI"), { kind: "below", price: "0.01" });
  assert.deepEqual(exit("Stop loss sell 10 CAT if down 12.25% in 5 minutes"), {
    kind: "drop",
    bps: 1225,
    minutes: 5,
  });
  assert.deepEqual(exit("Take profit sell 10 CAT at 2x from .010000000000000001 SUI"), {
    kind: "above",
    price: "0.020000000000000002",
  });
  assert.deepEqual(exit("if CAT rises 25% in 1 hour, sell 10 CAT"), {
    kind: "rise",
    bps: 2500,
    minutes: 60,
  });
  assert.deepEqual(exit("Sell 10 CAT if liquidity falls 20% within 3 minutes"), {
    kind: "liquidityDrop",
    bps: 2000,
    minutes: 3,
  });
  assert.deepEqual(exit("If CAT liquidity drops 10% in 5m, sell 10 CAT"), {
    kind: "liquidityDrop",
    bps: 1000,
    minutes: 5,
  });
});

test("incomplete or conflicting instructions never become partial drafts", () => {
  for (const text of [
    "limit buy 1 CAT at .1 SUI",
    "limit sell 1 SUI of CAT at .1 SUI",
    "limit sell 10 CAT at 1 USD",
    "limit sell 10 CAT at 0 SUI",
    "limit sell 10 CAT at .1 SUI and buy DOG",
    "take profit sell 10 CAT at 2x",
    "sell 10 CAT at 2x",
    "take profit sell all CAT at 2x from .1 SUI",
    "stop loss sell 10 CAT if up 5% in 5 minutes",
    "take profit sell 10 CAT if down 5% in 5 minutes",
    "buy 1 SUI of CAT every day 101 times",
    "buy 1 SUI of CAT every 0 minutes 2 times",
    "buy 1 SUI of CAT every day",
    "if CAT drops 20% in 61m, buy 1 SUI",
    "if CAT drops 20% in 5m, buy 1 SUI of DOG",
    "if CAT rises 50% in 5m, sell 1 DOG",
    "if CAT rises 50% in 5m, dca 1 SUI",
    "if CAT drops 20% in 5m, buy 1 USDC",
  ]) {
    const result = parseStrategy(text + " with 1% slippage");
    assert.ok(result && "help" in result, text);
  }
  for (const suffix of [
    "",
    " with 0% slippage",
    " with 0.001% slippage",
    " with 10.01% slippage",
    " with 1% slippage unless I say no",
  ]) {
    const result = parseStrategy("limit sell 10 CAT at 0.1 SUI" + suffix);
    assert.ok(result && "help" in result);
    assert.match(result.help, /slippage/i);
  }
});
