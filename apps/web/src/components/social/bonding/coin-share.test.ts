import assert from "node:assert/strict";
import test from "node:test";

import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { MarketEconomics } from "@blast/core/modules/launchpad-contract/v1.ts";
import { parseCoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { coinShareModel, poolCoinShareModel, type CoinShareInput } from "./coin-share.ts";
import { CARD_NOTE_LIMIT, cardText, shortNote, wrapNote } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";

const LAUNCH_ID = `0x${"ab".repeat(32)}`;
const page = (sellBurnBps: bigint) => ({ launchId: LAUNCH_ID, confirmed: true, fresh: { status: "read", launch: { sellBurnBps } } }) as unknown as CoinPage;
const economics = { price: "0.000002", inputs: { currencySupply: 1_200_000_000_000_000_000n, pendingBurnTotal: 150_000_000_000_000_000n, balance0x0: 50_000_000_000_000_000n, quoteDecimals: 9n } } as unknown as MarketEconomics;

const input = (over: Partial<CoinShareInput> = {}): CoinShareInput => ({
  page: page(200n), coinType: "0xabc::qsui::QSUI", symbol: "QSUI", name: "Quantum SUI", iconUrl: null,
  quoteSymbol: "ONE", quoteDecimals: 9, lifecycle: "trading", progress: 41, economics, price: "0.000002",
  opening: 180_000n * 10n ** 9n, terminal: 2_900_000n * 10n ** 9n, rate: null, description: null, boughtName: null, ...over,
});

test("the cap counts circulating coins, in dollars with a quote rate and in the quote coin without one", () => {
  const quoted = coinShareModel(input())!;
  assert.deepEqual([quoted.cap, quoted.start, quoted.end, quoted.quote], ["2K\u00a0ONE", "180K\u00a0ONE", "2.9M\u00a0ONE", "ONE"]);
  const usd = coinShareModel(input({ rate: "2", quoteSymbol: "SUI" }))!;
  assert.deepEqual([usd.cap, usd.start, usd.end, usd.quote], ["$4K", "$360K", "$5.8M", null]);
  assert.equal(coinShareModel(input({ price: null }))!.cap, null);
});

test("the shared link is the short, reversible launch link, well inside a 100-character profile field", () => {
  const { url } = coinShareModel(input())!;
  assert.match(url, /^https?:\/\/[^/]+\/coin\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  assert.deepEqual(parseCoinPageKey(url.split("/coin/")[1]!), { kind: "launch-id", launchId: LAUNCH_ID });
  assert.ok(new URL(url).host.length + url.split("/coin/")[1]!.length + "/coin/".length <= 100);
  assert.equal(coinShareModel(input({ boughtName: "qsui" }))!.url, `${SITE_ORIGIN}/coin/qsui`, "a bought name comes first");
});

test("the sell burn shows only while the coin trades on its curve", () => {
  assert.equal(coinShareModel(input())!.sellBurnBps, 200);
  assert.equal(coinShareModel(input({ lifecycle: "migrated" }))!.sellBurnBps, null);
  assert.equal(coinShareModel(input({ page: page(0n) }))!.sellBurnBps, null);
});

test("a long description keeps only a first sentence that fits, and the line wraps to two at most", () => {
  assert.equal(shortNote("Short and sweet."), "Short and sweet.");
  assert.equal(shortNote("First line fits. " + "x".repeat(CARD_NOTE_LIMIT)), "First line fits.");
  assert.equal(shortNote("y".repeat(CARD_NOTE_LIMIT + 1)), "");
  const lines = wrapNote("W".repeat(40) + " tail words here", 840, 30);
  assert.ok(lines.length <= 2 && lines.every((line) => line.length > 0));
});

test("a coin in a pool shares its market cap, or its price where no supply is tracked, and never a curve", () => {
  const coin = { coinType: "0xabc::joey::JOEY", symbol: "JOEY", name: "Joey", iconUrl: null, quoteSymbol: "SUI", graduated: false, url: "https://blast.fun/coin/joey" };
  const capped = poolCoinShareModel(coin, "1250000", null);
  assert.deepEqual([capped.cap, capped.stage, capped.quote, capped.progress, capped.start, capped.end, capped.sellBurnBps], ["$1.25M", "trading", null, null, null, null, null]);
  const drawn = cardText(capped, "");
  assert.deepEqual([drawn.capLabel, drawn.cap, drawn.progress], ["Market cap", "$1.25M", null]);
  const priced = cardText(poolCoinShareModel(coin, null, "$0.42"), "");
  assert.deepEqual([priced.capLabel, priced.cap], ["Price", "$0.42"]);
  const presale = poolCoinShareModel({ ...coin, graduated: true }, "1250000", null);
  assert.deepEqual([presale.stage, presale.url], ["graduated", coin.url]);
});
