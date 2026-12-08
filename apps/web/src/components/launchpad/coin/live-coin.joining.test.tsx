import assert from "node:assert/strict";
import test from "node:test";
import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

test("a coin's stream counts as joining only until its pool is live or unavailable", async (t) => {
  const { window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveCoin } = await import("./live-coin.ts");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  // Any tracked ecosystem coin with its own pool.
  const coin = INDEXED_POOL_COINS.find((item) => item.category !== "Legacy")!;
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input) === LIVE_TICKET_PATH ? liveTicket() : new Response(null, { status: 404 }));
  let joining: boolean[] = [];
  function Probe({ enabled }: Readonly<{ enabled: boolean }>) {
    joining.push(useLiveCoin({ coin: coin.coinType, pools: [coin.poolKey], expected: null, enabled }).joining);
    return null;
  }
  const container = window.document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    live.restore();
  });

  // Off: nothing to wait for.
  await act(async () => root.render(<Probe enabled={false} />));
  assert.equal(joining.at(-1), false);
  // On: joining from the first render, before the socket says anything, so the 24h move keeps its place.
  joining = [];
  await act(async () => root.render(<Probe enabled />));
  assert.equal(joining[0], true);
  const socket = await waitFor(() => live.sockets[0], "coin socket", 5_000);
  await act(async () => {
    socket.emit("hint", { type: "hello", provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 1, timestamp_ms: Date.now(), observed_ms: Date.now(), lag_ms: 0 } });
  });
  // The pool cannot be streamed: no stats will come, so the page stops holding for them.
  await act(async () => socket.emit("status", { state: "unavailable", pool_key: coin.poolKey }));
  await waitFor(() => joining.at(-1) === false, "joining ends when the pool is unavailable", 2_000);
  // Live with no stats yet (a quiet coin): not joining either.
  await act(async () => socket.emit("status", { state: "live", pool_key: coin.poolKey }));
  assert.equal(joining.at(-1), false);
});
