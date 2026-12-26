import assert from "node:assert/strict";
import test from "node:test";

import type { Venues } from "../venues/index.ts";
import { createPaper, type PaperResult } from "./paper.ts";
import type { Action, Condition, MarketEvent, SignalJob } from "./types.ts";

const launchId = "0x13cd3a476823a88cda5143a32a0b5a15fdf2fc37c123c589d38f73e14f22250f";
const coinType = "0x4d69c1257245972c26a488ccd9749b5885d4550cc881dc5bd465f56e8ab2cb8d::jj::JJ";
const other = "0x" + "1".repeat(64);
const asset = { launchId, symbol: "JJ", coinType };
const buy = {
  kind: "paperBuy" as const,
  amount: "1",
  slippageBps: 50,
  intervalMinutes: 5,
  count: 2,
};
const sell = { ...buy, kind: "paperSell" as const };

function skipped(result: PaperResult) {
  assert.equal(result.skipped, true, result.text);
  return result.text;
}

function quoted(result: PaperResult) {
  assert.equal(result.skipped, false, result.text);
  return result.text;
}

function plan(action: Action = buy, condition: Condition = { kind: "timer" }): SignalJob {
  const now = Date.now();
  const event: MarketEvent = {
    ...asset,
    id: "event",
    venue: "blast",
    kind: "buy",
    checkpoint: 14,
    at: now,
  };
  return {
    id: "job",
    dueAt: now,
    reason: "match",
    tick: 1,
    link: { accountId: "a", grantId: "g", telegramId: "1", address: other, linkedAtMs: 1 },
    event: condition.kind === "timer" ? null : event,
    rule: {
      id: "plan",
      state: "active",
      createdAt: 1,
      condition,
      action,
      scope: { venues: ["blast"], launchId, symbol: "JJ" },
    },
  };
}

function fixture() {
  const market: Awaited<ReturnType<Venues["read"]>> = {
    ...asset,
    lifecycle: "Live",
    asOf: new Date().toISOString(),
    checkpoint: "15",
    priceSui: "0.1",
    decimals: 6,
  };
  const quote = { input: "1", output: "10", minimum: "9.9", fee: "0" };
  const route = {
    coinType,
    input: "1",
    outputAtoms: "10000001",
    protocols: ["BlastFun"],
    blastPools: [launchId],
  };
  const tools = {
    preview: async () => ({ market, quote }),
    read: async () => market,
    aftermath: async () => route,
  };
  return { tools, market, quote, route, paper: createPaper(tools) };
}

test("scheduled buys use the plan's slippage and compare the same Blast pool", async () => {
  const { paper, route } = fixture();
  const job = plan();
  const summary = quoted(await paper(job));
  assert.match(summary, /Simulation · 1\/2 · Buy 1 SUI · JJ/);
  assert.match(summary, /Blast · Quote 10 · Minimum 9.95 tokens · 0.5% slippage/);
  assert.match(summary, /Aftermath via Blast · 10.000001 tokens/);
  assert.ok(summary.length < 300);
  route.blastPools = [other];
  assert.doesNotMatch(quoted(await paper({ ...job, tick: 2 })), /Aftermath|Skipped/);
});

test("buy limits round up one token atom and never simulate a worse average fill", async () => {
  const { paper, quote, route } = fixture();
  const job = plan({ ...buy, limitPrice: "0.3" }, { kind: "below", price: "0.3" });
  quote.output = "3.333333";
  assert.match(skipped(await paper(job)), /Skipped · .*limit/);
  quote.output = "3.333334";
  route.outputAtoms = "3333333";
  const summary = quoted(await paper(job));
  assert.match(summary, /Minimum 3.333334 tokens/);
  assert.doesNotMatch(summary, /Aftermath/);
  quote.output = "10";
  assert.match(quoted(await paper(job)), /Minimum 9.95 tokens/);
});

test("take profit protects the exact above threshold, stop loss remains a trigger", async (t) => {
  const { tools, quote } = fixture();
  const aftermath = t.mock.fn(tools.aftermath);
  const paper = createPaper({ ...tools, aftermath });
  const price = "0.10000000000000000000000000000000000001";
  const target = plan(sell, { kind: "above", price });
  quote.output = "0.1";
  assert.match(skipped(await paper(target)), /Skipped · .*limit/);
  quote.output = "0.100000001";
  assert.match(
    quoted(await paper(target)),
    /Sell 1 token · JJ\nBlast · Quote 0.100000001 · Minimum 0.100000001 SUI/,
  );
  assert.match(
    skipped(await paper(plan({ ...sell, limitPrice: "0.2" }, target.rule.condition))),
    /Skipped/,
  );
  quote.output = "0.08";
  assert.match(quoted(await paper(plan(sell, { kind: "below", price }))), /Minimum 0.0796 SUI/);
  assert.equal(aftermath.mock.callCount(), 0);
});

test("only tick one needs a fresh trigger, every tick needs the matching market", async () => {
  const { paper, market } = fixture();
  const job = plan(buy, { kind: "everyTrade" });
  job.rule.scope = { venues: ["blast"] };
  job.event!.at -= 60_000;
  assert.match(skipped(await paper(job)), /Stale signal/);
  job.tick = 2;
  assert.match(quoted(await paper(job)), /2\/2 · Buy.*\nBlast · Quote/);
  market.checkpoint = "13";
  assert.match(skipped(await paper(job)), /Stale Blast/);
  market.checkpoint = "15";
  market.asOf = new Date(Date.now() - 16_000).toISOString();
  assert.match(skipped(await paper(job)), /Stale Blast/);
});

test("failing closed for mismatched rules, event identity, other pads and ended launches", async () => {
  const { paper, market } = fixture();
  const job = plan(buy, { kind: "everyTrade" });
  for (const change of [
    { venue: "popular" as const },
    { symbol: "J" },
    { launchId: other },
    { coinType: other + "::jj::JJ" },
  ]) {
    assert.match(skipped(await paper({ ...job, event: { ...job.event!, ...change } })), /Skipped/);
  }
  assert.match(skipped(await paper({ ...job, event: null })), /Skipped/);
  assert.match(skipped(await paper({ ...job, tick: 3 })), /skipped/);
  market.launchId = other;
  assert.match(skipped(await paper(job)), /identity/);
  market.launchId = launchId;
  market.lifecycle = "Migrated";
  assert.match(skipped(await paper(job)), /not live/);
});

test("unrepresentable, partial or empty quotes never become simulated fills", async () => {
  const { paper, quote, tools } = fixture();
  const job = plan();
  for (const output of ["0", "0.0000001", "18446744073709.551616", "NaN"]) {
    quote.output = output;
    assert.match(skipped(await paper(job)), /Skipped/);
  }
  quote.output = "10";
  quote.input = "0.5";
  assert.match(skipped(await paper(job)), /partial/);
  const empty = createPaper({
    ...tools,
    preview: async () => ({ market: await tools.read(), quote: null }),
  });
  assert.match(skipped(await empty(job)), /Skipped/);
});

test("concurrent users share only venue reads, then the next tick refreshes", async (t) => {
  const { tools } = fixture();
  const preview = t.mock.fn(tools.preview);
  const read = t.mock.fn(tools.read);
  const aftermath = t.mock.fn(tools.aftermath);
  const paper = createPaper({ preview, read, aftermath });
  const otherPlan = plan({ ...buy, amount: "1.0", slippageBps: 100 });
  otherPlan.link = { ...otherPlan.link, telegramId: "2" };
  const [first, second] = await Promise.all([paper(plan()), paper(otherPlan)]);
  assert.match(quoted(first), /Minimum 9.95 /);
  assert.match(quoted(second), /Minimum 9.9 /);
  assert.deepEqual(preview.mock.calls[0].arguments, [launchId, "buy", "1"]);
  assert.deepEqual(aftermath.mock.calls[0].arguments, [coinType, "1"]);
  for (const call of [preview, read, aftermath]) assert.equal(call.mock.callCount(), 1);
  await paper(plan());
  for (const call of [preview, read, aftermath]) assert.equal(call.mock.callCount(), 2);
});

test("provider failures are isolated and a late comparison cannot revive an expired quote", async (t) => {
  const { tools } = fixture();
  const failed = async () => {
    throw new Error("do not expose");
  };
  const native = createPaper({ ...tools, preview: failed });
  assert.match(skipped(await native(plan())), /Skipped · Fresh quote unavailable\.$/);
  const fallback = createPaper({ ...tools, aftermath: failed });
  assert.doesNotMatch(quoted(await fallback(plan())), /Skipped|Aftermath|do not expose/);
  const now = Date.now();
  const late = createPaper({
    ...tools,
    aftermath: async () => {
      t.mock.method(Date, "now", () => now + 20_000);
      return tools.aftermath();
    },
  });
  assert.match(skipped(await late(plan())), /Skipped · .*expired/);
});
