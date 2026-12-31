import assert from "node:assert/strict";
import { test } from "node:test";

import { yourCoins } from "./your-coins.ts";

type Holding = Parameters<typeof yourCoins>[0];
const held = (usd: string | null) => ({ coin_type: `0x${usd}`, value_usd: usd });
const side = (worths: readonly (string | null)[], over: Partial<Holding> = {}) => {
  const coins = yourCoins({
    coins: worths.map(held), desktop: { coins: worths.map((usd, i) => ({ key: String(i), symbol: "MOON", value: usd ?? "\u2014", gain: null, buy: {}, dust: false })) },
    hidden: false, holdingsCurrent: true, holdingsMessage: null, state: { status: "ready", summary: {} }, toggle: () => {}, ...over,
  } as unknown as Holding, false);
  return coins && [coins.rows?.length, coins.total, coins.note];
};

test("Your coins never passes a part of the total off as the whole of it", () => {
  assert.deepEqual(side(["25.00", "17.00"]), [2, "$42.00", null]);
  assert.deepEqual(side([null]), [1, null, null], "nothing priced is unknown, not $0.00");
  assert.deepEqual(side(["25.00", null]), [2, "$25.00", "Some assets are unpriced."]);
  assert.deepEqual(side(["25.00", null], { hidden: true })![1], "••••");
});

test("Your coins says when its figures are old", () => {
  assert.deepEqual(side(["25.00"], { state: { status: "ready", summary: { outdated: true } } as never }), [1, "$25.00", "Not up to date."]);
  assert.deepEqual(side(["25.00"], { holdingsCurrent: false }), [1, "$25.00", "Not up to date."], "kept from before the balance changed");
  assert.deepEqual(side(["25.00"], { holdingsMessage: "Your coins did not load." }), [1, "$25.00", "Not up to date."]);
  assert.deepEqual(side([], { coins: null, holdingsMessage: "Your coins did not load." }), [0, null, undefined], "a failed first read shows no figure, and the card keeps its place");
});
