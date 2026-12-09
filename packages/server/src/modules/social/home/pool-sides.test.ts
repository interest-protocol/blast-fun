import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { poolNetsUsd, readPoolNets, type PoolSidesRow } from "./pool-sides.ts";

const USDC = "0xusdc::usdc::USDC";
const pool = (over: Partial<PoolSidesRow>): PoolSidesRow => ({
  coin_type: "0x1::joey::JOEY", pool_key: "blast_curve:0xa", quote_type: SUI_COIN_TYPE, quote_decimals: 9, quote_usd: "2", written: true,
  buy_quote: "0", sell_quote: "0", ...over,
});

test("a coin's net sums every pool's buys less its sells, each quote at its price", () => {
  const nets = poolNetsUsd([
    // The curve before graduation: 3 SUI bought, 1 SUI sold.
    pool({ buy_quote: "3000000000", sell_quote: "1000000000" }),
    // Its Cetus pool since: 0.5 SUI bought, 4 SUI sold.
    pool({ pool_key: "cetus:0xb", buy_quote: "500000000", sell_quote: "4000000000" }),
    // A USDC pool: 10 USDC bought.
    pool({ pool_key: "bluefin:0xc", quote_type: USDC, quote_decimals: 6, quote_usd: "1.0001", buy_quote: "10000000" }),
  ]);
  // SUI: 3.5 bought − 5 sold = −1.5 SUI = −$3.00; USDC: +$10.001. Net $7.001.
  assert.equal(nets.get("0x1::joey::JOEY"), "7.00");
});

test("nets round to the cent half away from zero, and a quiet window is a known zero, never -0.00", () => {
  const one = (buy: string, sell: string) => poolNetsUsd([pool({ quote_usd: "1", buy_quote: buy, sell_quote: sell })]).get("0x1::joey::JOEY");
  assert.equal(one("5000000", "0"), "0.01");
  assert.equal(one("0", "5000000"), "-0.01");
  assert.equal(one("0", "4999999"), "0.00");
  assert.equal(one("0", "0"), "0.00");
});

test("an unpriced quote that moved makes the net unknown; one whose sides cancel does not", () => {
  const nets = poolNetsUsd([
    pool({ coin_type: "0x1::a::A", buy_quote: "1000000000" }),
    pool({ coin_type: "0x1::a::A", pool_key: "cetus:0xu", quote_type: USDC, quote_decimals: 6, quote_usd: null, sell_quote: "1" }),
    pool({ coin_type: "0x1::b::B", buy_quote: "1000000000" }),
    pool({ coin_type: "0x1::b::B", pool_key: "cetus:0xv", quote_type: USDC, quote_decimals: null, quote_usd: null, buy_quote: "7", sell_quote: "7" }),
  ]);
  assert.equal(nets.get("0x1::a::A"), null);
  assert.equal(nets.get("0x1::b::B"), "2.00");
});

test("a pool blast-infra never wrote adds nothing, and a coin with none written has no net here", () => {
  const nets = poolNetsUsd([
    pool({ coin_type: "0x1::a::A", buy_quote: "1000000000" }),
    pool({ coin_type: "0x1::a::A", pool_key: "cetus:0xnew", written: false }),
    pool({ coin_type: "0x1::t::T", pool_key: "cetus:0xtracked", written: false }),
  ]);
  assert.deepEqual([...nets], [["0x1::a::A", "2.00"]]);
});

test("a malformed amount (a sell side below zero) is unknown, never a guess", () => {
  assert.equal(poolNetsUsd([pool({ sell_quote: "-5" })]).get("0x1::joey::JOEY"), null);
});

test("the read cuts the window at its first whole minute, asks for each coin's tracked pools and reads nothing for no coins", async () => {
  const calls: unknown[][] = [];
  const db = { read: async (_text: string, values: unknown[]) => { calls.push(values); return { rows: [] }; } } as unknown as ReadableDatabase;
  assert.deepEqual(await readPoolNets(db, [], "1h", 0), new Map());
  assert.equal(calls.length, 0);
  const tracked = INDEXED_POOL_COINS[0]!;
  const toMs = 1_800_000_030_000;
  await readPoolNets(db, ["0x1::joey::JOEY", tracked.coinType, "0x1::joey::JOEY"], "1h", toMs);
  const [coins, trackedCoins, trackedKeys, trackedQuotes, fromMs, to] = calls[0]!;
  assert.deepEqual(coins, ["0x1::joey::JOEY", tracked.coinType]);
  assert.ok((trackedKeys as string[]).includes(tracked.poolKey));
  assert.ok((trackedCoins as string[]).every((coinType) => coinType === tracked.coinType));
  assert.ok((trackedQuotes as string[]).every((quote) => quote === tracked.quote.coinType));
  // 1h before 30 s past a minute: the first minute that starts at or after it.
  assert.equal(fromMs, 1_800_000_030_000 - 3_600_000 + 30_000);
  assert.equal(to, toMs);
});
