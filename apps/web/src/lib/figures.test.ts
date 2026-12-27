// Every writer of a figure keeps one promise: an amount that is there never reads as nothing. A new writer joins the list
// below, or the second test names it.
import assert from "node:assert/strict";
import test from "node:test";

import * as core from "@blast/core/lib/format.ts";

import * as delta from "#web/components/blast-ui/kit/Delta.tsx";
import * as market from "./market-format.ts";

const plain = market.numberDecimal;
const QUOTE = { symbol: "SUI", decimals: 9 };
const atoms = (value: number) => String(BigInt(Math.round(value * 1e9)));

/** Each writer, given a positive amount from one billionth, the least a coin with nine decimals has, to a hundred billion. */
const WRITERS: Readonly<Record<string, (value: number) => string | null>> = {
  compactFigure: (value) => market.compactFigure(atoms(value), 9),
  balanceFigure: (value) => market.balanceFigure(BigInt(atoms(value)), 9),
  tickerAmount: (value) => market.tickerAmount(value, "SUI"),
  readablePrice: (value) => market.readablePrice(plain(value)),
  readableUsd: (value) => market.readableUsd(plain(value)),
  readableUsdWhole: (value) => market.readableUsdWhole(plain(value)),
  readableUsdPrice: (value) => market.readableUsdPrice(plain(value)),
  cents: core.cents,
  dollarsText: core.dollarsText,
  shortDollars: core.shortDollars,
  lineDollars: core.lineDollars,
  px: core.px,
  bxPx: core.bxPx,
  shortQty: core.shortQty,
  qty: core.qty,
  bxUsd: core.bxUsd,
  bxSigned: core.bxSigned,
  usdc: core.usdc,
  raisedShort: (value) => core.raisedShort(value, value * 3),
  qm: (value) => core.qm(QUOTE, { usd: plain(value), atoms: atoms(value) }),
  qs: (value) => core.qs(QUOTE, { usd: plain(value), atoms: atoms(value) }),
  qp: (value) => core.qp(QUOTE, { usd: plain(value), quote: plain(value) }),
};

/** Writers that do round a small amount to nothing. The caller decides, so a new caller of one of these asks first whether a small amount can come. */
const ROUNDS: Readonly<Record<string, (value: number) => string>> = {
  usd: core.usd, usd0: core.usd0, signedUsd0: core.signedUsd0, short: core.short, shortFloor: core.shortFloor,
  multiple: core.multiple, times2: core.times2,
  signPct: core.signPct, ppmPct: core.ppmPct, pctText: core.pctText, bpsShare: core.bpsShare, formatPercentChange: delta.formatPercentChange,
};

/** These answer a number, a part of a figure or an address, never an amount to read. */
const NOT_AMOUNTS = new Set(["fillPct", "fillPercent", "flooredDollars", "pnlPercent", "quoteUsd", "raisedAmount", "servedUsd", "shortAddress",
  "shortCoinType", "sumDollars", "tinyTargetFigures", "wholeCents"]);

const SIZES = Array.from({ length: 20 }, (_, at) => 10 ** (at - 9)).flatMap((size) => [1, 4.99, 9.95, 9.9996].map((part) => part * size));
const isLost = (text: string | null) => text === null || !/[1-9]/.test(text) || /NaN|Infinity|undefined|\de[+-]?\d|1,?000[KMBT]/.test(text);

for (const [name, write] of Object.entries(WRITERS)) {
  test(`${name} never writes an amount as nothing`, () => {
    assert.deepEqual(SIZES.filter((value) => isLost(write(value))).map((value) => `${plain(value)} reads ${write(value)}`), []);
  });
}

test("a writer that stopped rounding small amounts away moves to the first list", () => {
  assert.deepEqual(Object.entries(ROUNDS).filter(([, write]) => !SIZES.some((value) => isLost(write(value)))).map(([name]) => name), []);
});

test("each writer of the shared modules is on a list", () => {
  const names = Object.entries({ ...core, ...market, ...delta }).filter(([name, entry]) =>
    typeof entry === "function" && /usd|dollar|price|^b?x?px|short|qty|pct|percent|cents|figure|amount|^q[a-z]{1,2}$|multiple/i.test(name)).map(([name]) => name);
  assert.deepEqual(names.filter((name) => !(name in WRITERS) && !(name in ROUNDS) && !NOT_AMOUNTS.has(name)).sort(), []);
});
