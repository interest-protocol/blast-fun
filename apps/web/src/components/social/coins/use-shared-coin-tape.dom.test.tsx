import assert from "node:assert/strict";
import test from "node:test";

import type { MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { MarketStreamRequest } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { installLiveSocket } from "../../../../test/fixtures/lib/live-socket.testing.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { listedDayCounts, recentTrades } = await import("#web/components/social/bonding/listed-pressure.ts");
const { newestStretch, useSharedCoinTape } = await import("./use-shared-coin-tape.ts");

const swap = (checkpoint: number, side: "buy" | "sell", usd: string) => ({
  cursor: `${checkpoint}:0:0:0`, timestamp_ms: Date.now(), digest: "1".repeat(43), side, venue: "cetus", pool_id: `0x${"1".repeat(64)}`,
  coin_type: SUI_COIN_TYPE, quote_type: "0x2::usdc::USDC", quote_amount: "1", base_amount: "1", usd_value: usd, sender: `0x${checkpoint}`,
}) as unknown as MarketCoinSwap;

// This fails if the swaps after the snapshot, which are past its last checkpoint, are left out of the latest trades.
test("each live SUI swap moves the last trades' split, and a gap starts it anew", async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const socket = installLiveSocket();
  let listener: MarketStreamRequest["listener"] | undefined;
  t.mock.method(MarketStreamHub.prototype, "subscribe", (request: MarketStreamRequest) => {
    listener = request.listener;
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); socket.restore(); });
  function Probe() {
    const tape = useSharedCoinTape(SUI_COIN_TYPE, `cetus:0x${"1".repeat(64)}`, true);
    const swaps = newestStretch(tape);
    const day = { scope: "cetus_bluefin", count: 40, sides: { buys: 30, sells: 10 }, to_ms: Date.now(), market_checkpoint: 100 } as const;
    const recent = recentTrades({ swaps, live: tape.live });
    return <>
      <output data-day={listedDayCounts(day, swaps, Date.now()) ? "stands" : "passed"}>{recent && `${recent.pressure!.bought}/${recent.pressure!.sold}`}</output>
      <p>{recent && `${recent.count} ${recent.live ? "live" : "known"} ${Date.now() - recent.at!}`}</p>
    </>;
  }
  await act(async () => root.render(<Probe />));
  const tell = (swaps: readonly MarketCoinSwap[], fresh: MarketCoinSwap | null, fromCheckpoint: number, throughCheckpoint: number) =>
    act(async () => listener!.coinTape!(swaps, fresh, { fromCheckpoint, throughCheckpoint }));
  const split = () => container.querySelector("output")?.textContent;
  assert.equal(split(), "", "nothing before the tape");
  const first = [swap(100, "buy", "10"), swap(95, "sell", "10")].map(row => ({ ...row, timestamp_ms: now - 480_000 }));
  await tell(first, null, 90, 100);
  const summary = () => container.querySelector("p")?.textContent ?? "";
  assert.equal(summary(), "2 known 480000");
  await act(async () => listener!.state("live"));
  assert.equal(summary(), "2 live 480000");
  const day = () => container.querySelector("output")?.getAttribute("data-day");
  assert.equal(day(), "stands");
  assert.equal(split(), "10/10");
  let swaps = [swap(101, "buy", "30"), ...first];
  await tell(swaps, swaps[0]!, 90, 100);
  assert.equal(split(), "40/10");
  assert.equal(day(), "passed");
  assert.equal(summary(), "3 live 0");
  const sell = { ...swap(102, "sell", "200"), venue: "bluefin" as const };
  swaps = [sell, ...swaps];
  await tell(swaps, sell, 90, 100);
  await tell(swaps, sell, 90, 100);
  assert.equal(split(), "40/210", "both pools count and a replay adds nothing");
  await act(async () => listener!.state("reconnecting"));
  assert.equal(summary(), "4 known 0");
  await act(async () => listener!.state("live"));
  await tell(swaps, null, 90, 102);
  assert.equal(split(), "40/210");
  swaps = Array.from({ length: 20 }, (_, index) => swap(140 - index, "sell", "1"));
  await tell(swaps, swaps[0]!, 90, 100);
  assert.equal(split(), "0/20", "the snapshot's own swaps have all been passed");
  await tell([swap(500, "buy", "7")], null, 490, 500);
  assert.equal(split(), "7/0", "nothing from before the gap");
  assert.equal(summary(), "1 live 0");
});
