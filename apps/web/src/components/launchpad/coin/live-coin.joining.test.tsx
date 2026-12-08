import assert from "node:assert/strict";
import test from "node:test";
import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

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
  function Probe({ enabled }: Readonly<{ enabled: boolean }>) {
    const value = useLiveCoin({ coin: coin.coinType, pools: [coin.poolKey], expected: null, enabled });
    joining.push(value.joining);
    live = value.live;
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

test("a coin opened in a background tab keeps its place until shown, then for the hold limit", async (t) => {
  const { window } = installTestDom();
  let visibility = "hidden";
  Object.defineProperty(window.document, "visibilityState", { configurable: true, get: () => visibility });
  // The hold timers, fired by hand; every other timer runs as usual.
  const holds: (() => void)[] = [];
  const realSetTimeout = window.setTimeout.bind(window);
  t.mock.method(window, "setTimeout", ((run: () => void, ms?: number) => {
    if (ms !== 5_000) return realSetTimeout(run, ms);
    holds.push(run);
    return 0;
  }) as typeof window.setTimeout);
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
  await waitFor(() => holds.length === 1, "the first hold", 2_000);
  // The hold runs out while hidden: still held, since the trader has not seen the page yet.
  await act(async () => holds[0]!());
  assert.equal(joining.at(-1), true, "a hidden tab keeps holding");
  // Shown: the hold restarts rather than releasing at once, and ends when it runs out.
  visibility = "visible";
  await act(async () => window.document.dispatchEvent(new window.Event("visibilitychange")));
  await waitFor(() => holds.length === 2, "the hold restarts once shown", 2_000);
  assert.equal(joining.at(-1), true, "shown again, still held");
  await act(async () => holds[1]!());
  assert.equal(joining.at(-1), false, "released when the restarted hold runs out");
});

test("a shown tab that goes offline before the first answer still stops holding", async (t) => {
  const { window } = installTestDom();
  let online = true;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  const holds: (() => void)[] = [];
  const realSetTimeout = window.setTimeout.bind(window);
  t.mock.method(window, "setTimeout", ((run: () => void, ms?: number) => {
    if (ms !== 5_000) return realSetTimeout(run, ms);
    holds.push(run);
    return 0;
  }) as typeof window.setTimeout);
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
  await waitFor(() => holds.length === 1, "the first hold", 2_000);
  // Offline while shown: the hub pauses the stream, but the trader is looking at the page.
  online = false;
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  await act(async () => holds[0]!());
  assert.equal(joining.at(-1), false, "a shown tab stops holding even while paused offline");
});
