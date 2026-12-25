import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { defineBlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import { NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { readCurve } from "./curve-read";
import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";
import { TradeUnavailableNotice } from "#web/components/blast-ui/blocks/coin/TradeUnavailableNotice.tsx";
import { indicativeEstimate } from "./curve-trade-rail-model";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";

const deployment = defineBlastDeployment(NON_PRODUCTION_MANIFEST);

test("the signed-out buy estimate names the Meme fee as well as the SUI fee", async () => {
  const fixture = createTradeFixtureChain();
  fixture.state.curve.memeFeeBps = 100n;
  const read = await readCurve(fixture.client, deployment, TRADE_LAUNCH_ID, 1_790_000_000_000);
  assert.equal(read.status, "ok");
  if (read.status !== "ok") return;
  const estimate = indicativeEstimate(read.curve, { launchId: TRADE_LAUNCH_ID, direction: "buy", amount: "10", slippageBps: 100n }, "buy");
  assert.match(estimate?.detail ?? "", /^[\d.,]+ SUI and [\d.,]+ TOAD$/);
  fixture.state.curve.memeFeeBps = 0n;
  const free = await readCurve(fixture.client, deployment, TRADE_LAUNCH_ID, 1_790_000_000_000);
  if (free.status !== "ok") return assert.fail("curve read");
  assert.match(indicativeEstimate(free.curve, { launchId: TRADE_LAUNCH_ID, direction: "buy", amount: "10", slippageBps: 100n }, "buy")?.detail ?? "", /^[\d.,]+ SUI$/);
});

test("estimates show buy refunds separately and omit zero sell burn and Meme fees", async () => {
  const fixture = createTradeFixtureChain();
  fixture.state.sellBurnBps = 0n;
  fixture.state.curve.memeFeeBps = 0n;
  const read = await readCurve(fixture.client, deployment, TRADE_LAUNCH_ID, 1_790_000_000_000);
  if (read.status !== "ok") return assert.fail("curve read");
  const buy = indicativeEstimate(read.curve, { launchId: TRADE_LAUNCH_ID, direction: "buy", amount: "50000", slippageBps: 100n }, "buy");
  const sell = indicativeEstimate(read.curve, { launchId: TRADE_LAUNCH_ID, direction: "sell", amount: "100", slippageBps: 100n }, "sell");
  assert.equal(buy?.bond?.afterBps, 10_000n);
  assert.equal(buy?.bond?.reserve, read.curve.launch.realQuoteReserve);
  assert.equal(sell?.bond, undefined);
  assert.match(buy?.refund ?? "", /^[\d.,]+ SUI$/);
  assert.match(buy?.detail ?? "", /^[\d.,]+ SUI$/);
  assert.match(sell?.detail ?? "", /^[\d.,]+ SUI$/);
  assert.equal(sell?.burn, undefined);
  assert.equal(sell?.refund, undefined);
});

test("a sale's burn rate is known before the press", async () => {
  const fixture = createTradeFixtureChain();
  const read = await readCurve(fixture.client, deployment, TRADE_LAUNCH_ID, 1_790_000_000_000);
  if (read.status !== "ok") return assert.fail("curve read");
  const sell = indicativeEstimate(read.curve, { launchId: TRADE_LAUNCH_ID, direction: "sell", amount: "100", slippageBps: 100n }, "sell");
  assert.equal(sell?.burnRate, "2% of the sale, after fee");
});

test("without a released deployment the rail says so and offers nothing to sign", () => {
  const html = renderToStaticMarkup(<TradeUnavailableNotice reason="Trading opens once this app is connected to a released Blast deployment." />);
  assert.match(html, /data-trade-unavailable/);
  assert.doesNotMatch(html, /<button/);
});

test("Home's can't-buy message keeps its sentence in the status and its code on the line under it", () => {
  const html = renderToStaticMarkup(<TradeUnavailableNotice reason={diagnosticMessage(publicErrorCopy("trade_coin_mismatch"), { code: "trade_coin_mismatch" })} />);
  assert.match(html, /This coin can’t be bought here\. Open its page to trade\.<\/span><span class="err-code">Code: trade_coin_mismatch\.<\/span><\/p>/);
});
