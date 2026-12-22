import assert from "node:assert/strict";
import test from "node:test";
import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { installTestDom, waitFor, type TestDom } from "../../../../test/fixtures/social/test-dom.ts";

/**
 * Captures the hook's hold timers (JOIN_HOLD_MS) so a test fires them by hand; every other timer, the
 * hub's included, runs as usual. Cleared holds drop out, and `stop` hands later timers back to the clock.
 */
function captureHolds(window: TestDom["window"], holdMs: number) {
  const holds = new Map<number, () => void>();
  const realSet = window.setTimeout.bind(window);
  const realClear = window.clearTimeout.bind(window);
  let next = 1_000_000;
  let on = true;
  window.setTimeout = ((run: () => void, ms?: number) => {
    // The stream has waits of the same length.
    if (!on || ms !== holdMs || !new Error().stack?.includes("live-coin.ts")) return realSet(run, ms);
    const id = next++;
    holds.set(id, run);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined && holds.delete(id)) return;
    realClear(id);
  }) as typeof window.clearTimeout;
  return {
    /** The holds still scheduled. */
    get count() { return holds.size; },
    /** Runs the newest scheduled hold. */
    fire() {
      const [id, run] = [...holds].at(-1)!;
      holds.delete(id);
      run();
    },
    stop() {
      on = false;
      window.setTimeout = realSet as typeof window.setTimeout;
      window.clearTimeout = realClear as typeof window.clearTimeout;
    },
  };
}

test("a coin's stream holds the 24h move until its pool first settles, and never again", async (t) => {
  const { window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveCoin } = await import("./live-coin.ts");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  // Any tracked ecosystem coin with its own pool.
  const coin = INDEXED_POOL_COINS.find((item) => item.category !== "Legacy")!;
  const sockets = installLiveSocket();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input) === LIVE_TICKET_PATH ? liveTicket() : new Response(null, { status: 404 }));
  let joining: boolean[] = [];
  let live = false;
  const snapshots: unknown[] = [];
  function Probe({ enabled }: Readonly<{ enabled: boolean }>) {
    const value = useLiveCoin({ coin: coin.coinType, pools: [coin.poolKey], expected: null, enabled });
    joining.push(value.joining);
    live = value.live;
    snapshots.push(value.devHealth);
    return null;
  }
  const container = window.document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    sockets.restore();
  });

  // Off: nothing to wait for.
  await act(async () => root.render(<Probe enabled={false} />));
  assert.equal(joining.at(-1), false);
  // On: joining from the first render, before the socket says anything, so the 24h move keeps its place.
  joining = [];
  await act(async () => root.render(<Probe enabled />));
  assert.equal(joining[0], true);
  const socket = await waitFor(() => sockets.sockets[0], "coin socket", 5_000);
  const provenance = (checkpoint: number) => ({ network: "mainnet", deployment_fingerprint: null, checkpoint, timestamp_ms: Date.now(), observed_ms: Date.now(), lag_ms: 0 });
  await act(async () => socket.emit("hint", { type: "hello", provenance: provenance(1) }));
  // The relay is still fencing the pool: its first stats may yet come, so the slot stays held.
  await act(async () => socket.emit("status", { state: "recovering", pool_key: coin.poolKey }));
  assert.equal(joining.at(-1), true, "recovering on first join still holds");
  // Fenced live (a quiet coin with no stats yet): the page stops holding.
  await act(async () => socket.emit("status", { state: "live", pool_key: coin.poolKey, checkpoint: 2, cursor: "2:0:0:0", provenance: provenance(2) }));
  await waitFor(() => joining.at(-1) === false, "joining ends once the pool is live", 2_000);
  assert.equal(live, true, "the fence made the pool live");
  const health = { coin: coin.coinType, checkpoint: 1, dev_bps: "400", dev_sold: true, dev_bought_bps: "1000", dev_sold_meme_bps: "600" };
  await act(async () => socket.emit("status", { state: "live", pool_key: coin.poolKey, checkpoint: 3, cursor: "2:0:0:0", provenance: provenance(3), dev_health: health }));
  assert.deepEqual(snapshots.at(-1), { ...health, asOf: 3 }, "an unchanged cursor can still bring the dev totals");
  await act(async () => socket.emit("status", { state: "live", pool_key: coin.poolKey, checkpoint: 4, cursor: "2:0:0:0", provenance: provenance(4) }));
  assert.equal(snapshots.at(-1), undefined, "a fence without health clears the prior snapshot");
  await act(async () => socket.emit("status", { state: "live", pool_key: coin.poolKey, checkpoint: 5, cursor: "2:0:0:0", provenance: provenance(5), dev_health: health }));
  assert.deepEqual(snapshots.at(-1), { ...health, asOf: 5 });
  await act(async () => socket.emit("status", { state: "recovering", pool_key: coin.poolKey }));
  assert.equal(snapshots.at(-1), undefined, "a recovering pool no longer has a trusted fence");
  // A drop and a retry never hold the slot again: no flicker on every backoff.
  const settled = joining.length;
  await act(async () => socket.drop());
  await waitFor(() => sockets.sockets[1], "the retry's socket", 10_000);
  assert.deepEqual(joining.slice(settled).filter(Boolean), [], "a reconnect never re-holds the slot");
});

test("a coin whose pool cannot be streamed stops holding at once", async (t) => {
  const { window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveCoin } = await import("./live-coin.ts");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  const coin = INDEXED_POOL_COINS.find((item) => item.category !== "Legacy")!;
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input) === LIVE_TICKET_PATH ? liveTicket() : new Response(null, { status: 404 }));
  const joining: boolean[] = [];
  function Probe() {
    joining.push(useLiveCoin({ coin: coin.coinType, pools: [coin.poolKey], expected: null, enabled: true }).joining);
    return null;
  }
  const root = createRoot(window.document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    live.restore();
  });
  await act(async () => root.render(<Probe />));
  assert.equal(joining[0], true);
  const socket = await waitFor(() => live.sockets[0], "coin socket", 5_000);
  await act(async () => socket.emit("hint", { type: "hello", provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 1, timestamp_ms: Date.now(), observed_ms: Date.now(), lag_ms: 0 } }));
  await act(async () => socket.emit("status", { state: "unavailable", pool_key: coin.poolKey }));
  await waitFor(() => joining.at(-1) === false, "joining ends when the pool is unavailable", 2_000);
});

test("a pool stuck before its first answer stops holding after a few seconds", async (t) => {
  const { window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveCoin } = await import("./live-coin.ts");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  const coin = INDEXED_POOL_COINS.find((item) => item.category !== "Legacy")!;
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input) === LIVE_TICKET_PATH ? liveTicket() : new Response(null, { status: 404 }));
  const joining: boolean[] = [];
  function Probe() {
    joining.push(useLiveCoin({ coin: coin.coinType, pools: [coin.poolKey], expected: null, enabled: true }).joining);
    return null;
  }
  const root = createRoot(window.document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    live.restore();
  });
  await act(async () => root.render(<Probe />));
  const socket = await waitFor(() => live.sockets[0], "coin socket", 5_000);
  await act(async () => socket.emit("hint", { type: "hello", provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 1, timestamp_ms: Date.now(), observed_ms: Date.now(), lag_ms: 0 } }));
  // The relay keeps failing the pool's first snapshot: it never fences.
  await act(async () => socket.emit("status", { state: "recovering", pool_key: coin.poolKey }));
  assert.equal(joining.at(-1), true);
  await waitFor(() => joining.at(-1) === false, "joining ends without a fence", 8_000);
});

async function holdProbe(t: import("node:test").TestContext, setup?: (window: TestDom["window"]) => void) {
  const { window } = installTestDom();
  setup?.(window);
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveCoin, JOIN_HOLD_MS } = await import("./live-coin.ts");
  const holds = captureHolds(window, JOIN_HOLD_MS);
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  const coin = INDEXED_POOL_COINS.find((item) => item.category !== "Legacy")!;
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input) === LIVE_TICKET_PATH ? liveTicket() : new Response(null, { status: 404 }));
  const joining: boolean[] = [];
  function Probe() {
    joining.push(useLiveCoin({ coin: coin.coinType, pools: [coin.poolKey], expected: null, enabled: true }).joining);
    return null;
  }
  const root = createRoot(window.document.createElement("div"));
  t.after(async () => {
    // The hub's own timers (its linger close among them) run on the real clock from here.
    holds.stop();
    await act(async () => root.unmount());
    live.restore();
  });
  await act(async () => root.render(<Probe />));
  await waitFor(() => holds.count === 1, "the first hold", 2_000);
  return { window, act, holds, joining };
}

test("a coin opened in a background tab keeps its place until shown, then for the hold limit", async (t) => {
  let visibility = "hidden";
  const { window, act, holds, joining } = await holdProbe(t, (window) =>
    Object.defineProperty(window.document, "visibilityState", { configurable: true, get: () => visibility }));
  // The hold runs out while hidden: still held, since the trader has not seen the page yet.
  await act(async () => holds.fire());
  assert.equal(joining.at(-1), true, "a hidden tab keeps holding");
  // Shown: the hold restarts rather than releasing at once, and ends when it runs out.
  visibility = "visible";
  await act(async () => window.document.dispatchEvent(new window.Event("visibilitychange")));
  assert.equal(holds.count, 1, "the hold restarts once shown");
  assert.equal(joining.at(-1), true, "shown again, still held");
  await act(async () => holds.fire());
  assert.equal(joining.at(-1), false, "released when the restarted hold runs out");
});

test("a shown tab that goes offline before the first answer still stops holding", async (t) => {
  let online = true;
  const { window, act, holds, joining } = await holdProbe(t, (window) =>
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online }));
  // Offline while shown: the hub pauses the stream, but the trader is looking at the page.
  online = false;
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  await act(async () => holds.fire());
  assert.equal(joining.at(-1), false, "a shown tab stops holding even while paused offline");
});

test("a tab hidden while offline and shown still offline stops holding", async (t) => {
  let visibility = "hidden";
  const online = false;
  const { window, act, holds, joining } = await holdProbe(t, (window) => {
    Object.defineProperty(window.document, "visibilityState", { configurable: true, get: () => visibility });
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  });
  await act(async () => holds.fire());
  assert.equal(joining.at(-1), true, "hidden, it waits");
  // Shown, still offline: the pool stays paused, yet the page is in view, so the hold restarts and ends.
  visibility = "visible";
  await act(async () => window.document.dispatchEvent(new window.Event("visibilitychange")));
  assert.equal(holds.count, 1, "the hold restarts once shown");
  await act(async () => holds.fire());
  assert.equal(joining.at(-1), false, "released while still offline");
});
