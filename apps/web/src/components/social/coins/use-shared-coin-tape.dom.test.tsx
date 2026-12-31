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
const { useSharedCoinTape } = await import("./use-shared-coin-tape.ts");

const swap = (checkpoint: number, side: "buy" | "sell", usd: string) => ({
  cursor: `${checkpoint}:0:0:0`, timestamp_ms: Date.now(), digest: "1".repeat(43), side, venue: "cetus", pool_id: `0x${"1".repeat(64)}`,
  coin_type: SUI_COIN_TYPE, quote_type: "0x2::usdc::USDC", quote_amount: "1", base_amount: "1", usd_value: usd, sender: `0x${checkpoint}`,
}) as unknown as MarketCoinSwap;

test("the tape keeps every live SUI swap once, from both pools, and a gap starts a stretch of its own", async (t) => {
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
    const { fromCheckpoint } = tape.data?.coverage[0] ?? {};
    return <output>{tape.data && `${tape.live ? "live" : "known"} ${tape.data.swaps.map(({ cursor }) => cursor.split(":")[0]).join(" ")} from ${fromCheckpoint}, cue ${tape.data.cue!.trade.cursor.split(":")[0]}`}</output>;
  }
  await act(async () => root.render(<Probe />));
  const tell = (swaps: readonly MarketCoinSwap[], fresh: MarketCoinSwap | null, fromCheckpoint: number, throughCheckpoint: number) =>
    act(async () => listener!.coinTape!(swaps, fresh, { fromCheckpoint, throughCheckpoint }));
  const said = () => container.querySelector("output")!.textContent;
  assert.equal(said(), "", "nothing before the tape");
  const first = [swap(100, "buy", "10"), swap(95, "sell", "10")];
  await tell(first, null, 90, 100);
  assert.equal(said(), "known 100 95 from 90, cue 100");
  await act(async () => listener!.state("live"));
  const sell = { ...swap(102, "sell", "200"), venue: "bluefin" as const };
  const swaps = [sell, swap(101, "buy", "30"), ...first];
  await tell(swaps, sell, 90, 100);
  await tell(swaps, sell, 90, 100);
  assert.equal(said(), "live 102 101 100 95 from 90, cue 102", "a replay adds nothing");
  await act(async () => listener!.state("reconnecting"));
  assert.equal(said(), "known 102 101 100 95 from 90, cue 102");
  await act(async () => listener!.state("live"));
  await tell([swap(500, "buy", "7")], null, 490, 500);
  assert.match(said()!, /^live 500 .* from 490, cue 500$/);
});
