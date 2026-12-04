import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { publishChartRound } = await import("../chart/chart-live-round");
const { OpeningRoundState, OpeningRoundUnavailable } = await import("./OpeningRoundFacts");
const { liveBidderCount, roundReadTiming } = await import("./opening-round-facts-model");

let refreshes = 0;
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() { refreshes += 1; }, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
const routed = (node: ReactNode) => <AppRouterContext value={router}>{node}</AppRouterContext>;

const POOL = `blast_curve:0x${"a1".repeat(32)}`;
const DEPLOYMENT = "ab".repeat(32);
const expected = { network: "mainnet" as const, deployment: DEPLOYMENT };
const round = { startsAtMs: 1_790_200_000_000, endsAtMs: 1_790_203_600_000, totalQuote: 1n, quoteType: "0x2::sui::SUI", readAtMs: 1_790_200_600_000 };
const provenance = (checkpoint: number, lagMs: number | null = 20, deployment = DEPLOYMENT): Provenance => ({ source: "blast-infra", network: "mainnet", deployment, checkpoint, timestampMs: 1, observedAt: 1, lagMs });
const pushed = (checkpoint: number, bidderCount: number, lagMs: number | null = 20, deployment = DEPLOYMENT) => ({
  poolKey: POOL,
  provenance: provenance(checkpoint, lagMs, deployment),
  openingRound: { durationMs: 1n, startsAtMs: 1n, endsAtMs: 2n, totalCommittedQuote: 1n, bidderCount, settlement: null, deliveredCount: 0, undeliveredCount: bidderCount, state: "open" as const },
});
const bidders = (checkpoint: number | null = 10) => ({ count: 2, stale: false, live: { poolKey: POOL, expected, checkpoint } });

test("a pushed round replaces the indexed count only from a later checkpoint", () => {
  assert.deepEqual(liveBidderCount(bidders(), null), bidders());
  assert.deepEqual(liveBidderCount(bidders(), pushed(10, 9)), bidders(), "the page's own checkpoint stays authoritative");
  assert.deepEqual(liveBidderCount(bidders(), pushed(11, 3)), { count: 3, stale: false });
  assert.deepEqual(liveBidderCount(bidders(), pushed(11, 3, 600_000)), { count: 3, stale: true });
  assert.deepEqual(liveBidderCount(bidders(), pushed(11, 3, null)), { count: 3, stale: true },
    "a round that reports no lag has unknown freshness, which is not the same as fresh");
  assert.deepEqual(liveBidderCount(bidders(), { ...pushed(11, 3), poolKey: `blast_curve:0x${"b2".repeat(32)}` }), bidders(), "another pool's round");
  assert.deepEqual(liveBidderCount({ ...bidders(), live: null }, pushed(11, 3)), { ...bidders(), live: null });
});

test("the coin page's bidder count follows the chart stream's newer rounds and ignores older or foreign ones", async () => {
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const text = () => container.textContent ?? "";
  try {
    await act(async () => root.render(routed(<OpeningRoundUnavailable round={round} bidders={bidders()} reason="x" />)));
    assert.match(text(), /Bidders2/);
    await act(async () => publishChartRound(pushed(12, 5)));
    assert.match(text(), /Bidders5/);
    await act(async () => publishChartRound(pushed(11, 4)));
    assert.match(text(), /Bidders5/, "an older round never replaces a newer one");
    await act(async () => publishChartRound(pushed(13, 7, 20, "cd".repeat(32))));
    assert.match(text(), /Bidders5/, "a foreign deployment's round is ignored");
    // A refreshed page at a later checkpoint is authoritative again.
    await act(async () => root.render(routed(<OpeningRoundUnavailable round={round} bidders={{ ...bidders(14), count: 6 }} reason="x" />)));
    assert.match(text(), /Bidders6/);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("only the server's read ends the round; past the end on this device it reads Sui and says so as an estimate", async () => {
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const text = () => container.textContent ?? "";
  const now = Date.now();
  // A round this file has not rendered yet, ended by this device's clock but read by the server before its end.
  const timedOut = { ...round, endsAtMs: now - 1_000, readAtMs: now - 5_000 };
  const before = refreshes;
  const timing = { ...roundReadTiming };
  Object.assign(roundReadTiming, { spreadMs: 0, retryMs: 60_000 });
  try {
    await act(async () => root.render(routed(<OpeningRoundState endsAtMs={now + 3_600_000} readAtMs={now} />)));
    assert.match(text(), /bids are open/);
    assert.equal(refreshes, before);
    await act(async () => root.render(routed(<OpeningRoundState endsAtMs={timedOut.endsAtMs} readAtMs={timedOut.readAtMs} />)));
    assert.match(text(), /time is up on this device's clock; reading Sui again/);
    assert.doesNotMatch(text(), /settle/);
    await waitFor(() => refreshes === before + 1, "one fresh read, even with the live screen resting");
    await act(async () => root.render(routed(<><OpeningRoundState endsAtMs={timedOut.endsAtMs} readAtMs={timedOut.readAtMs} /><OpeningRoundUnavailable round={timedOut} bidders={null} reason="x" /></>)));
    assert.doesNotMatch(text(), /the round has ended/);
    assert.match(text(), /Time left.*ended by this device's clock as counted here; reading Sui again/);
    // This device's clock ran fast: the fresh read is still 200 ms before the end. Ask again just after it.
    const early = timedOut.endsAtMs - 200;
    await act(async () => root.render(routed(<OpeningRoundState endsAtMs={timedOut.endsAtMs} readAtMs={early} />)));
    assert.match(text(), /reading Sui again/);
    assert.equal(refreshes, before + 1, "the second view and the follow-up wait; the follow-up for the time the server says is left");
    await waitFor(() => refreshes === before + 2, "one more read once the server's time is up");
    await act(async () => root.render(routed(<p />)));
    await act(async () => root.render(routed(<OpeningRoundState endsAtMs={timedOut.endsAtMs} readAtMs={early} />)));
    assert.equal(refreshes, before + 2, "a remount with the same read waits for the retry gap");
    await act(async () => root.render(routed(<OpeningRoundState endsAtMs={timedOut.endsAtMs} readAtMs={timedOut.endsAtMs} />)));
    assert.match(text(), /Opening round ended on .*Anyone can settle it/);
  } finally {
    Object.assign(roundReadTiming, timing);
    await act(async () => root.unmount());
    container.remove();
  }
});

test("an unanswered round-end read is asked again, and a hidden tab waits until it is shown", async () => {
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const now = Date.now();
  const before = refreshes;
  const timing = { ...roundReadTiming };
  Object.assign(roundReadTiming, { spreadMs: 0, retryMs: 100, retryCapMs: 100 });
  const hidden = Object.getOwnPropertyDescriptor(dom.document, "hidden");
  let isHidden = true;
  let hiddenReads = 0;
  Object.defineProperty(dom.document, "hidden", { configurable: true, get: () => (hiddenReads += 1, isHidden) });
  try {
    await act(async () => root.render(routed(<OpeningRoundState endsAtMs={now - 2_000} readAtMs={now - 9_000} />)));
    await waitFor(() => hiddenReads >= 1, "the round-end ask ran in the hidden tab");
    assert.equal(refreshes, before, "no read from a hidden tab");
    isHidden = false;
    await act(async () => dom.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    assert.equal(refreshes, before + 1);
    await waitFor(() => refreshes >= before + 2, "asked again when the read never lands");
  } finally {
    if (hidden) Object.defineProperty(dom.document, "hidden", hidden);
    else delete (dom.document as { hidden?: boolean }).hidden;
    Object.assign(roundReadTiming, timing);
    await act(async () => root.unmount());
    container.remove();
  }
});

test("a view never skips its own retry while the gap doubles, even with the shortest jitter", async () => {
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const now = Date.now();
  const before = refreshes;
  const timing = { ...roundReadTiming };
  const random = Math.random;
  Object.assign(roundReadTiming, { spreadMs: 0, retryMs: 100, retryCapMs: 800 });
  Math.random = () => 0;
  try {
    await act(async () => root.render(routed(<OpeningRoundState endsAtMs={now - 3_000} readAtMs={now - 9_000} />)));
    const start = performance.now();
    // Asks at 0, 75, 225 and 525 ms: each retry comes after 0.75 of a doubling gap. A guard that skipped a view's
    // own retry would put the fourth ask near 1.7 s.
    await waitFor(() => refreshes >= before + 4, "every retry goes out while the gap doubles", 3_000);
    assert.ok(performance.now() - start < 1_200, "no retry skipped");
  } finally {
    Math.random = random;
    Object.assign(roundReadTiming, timing);
    await act(async () => root.unmount());
    container.remove();
  }
});
