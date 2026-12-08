import assert from "node:assert/strict";
import test from "node:test";
import { onlineManager } from "@tanstack/react-query";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { LIVE_TICKET_PATH, installLiveSocket, liveTicket } from "../../../test/fixtures/lib/live-socket.testing.ts";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { ServiceStatus } from "./ServiceStatus";
import { impactLine, useListsLate } from "./service-status.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

// Use the same query in both responsive instances, as the real shell does.
test("More entries share a probe with warnings that appear only for a confirmed disruption", async (t) => {
  const client = createTestQueryClient();
  let mode = "healthy";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (input: unknown) => {
    assert.equal(input, "/api/social/health");
    calls += 1;
    if (mode === "error") return new Response("unavailable", { status: 503 });
    if (mode === "malformed") return Response.json({});
    return Response.json({
      checkedAt: Date.now(), backend: "healthy",
      sui: { status: mode === "stalled" ? "stale" : "healthy", checkpoint: "9007199254740993", timestampMs: Date.now() },
    });
  });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <><ServiceStatus /><ServiceStatus mobile /><ServiceStatus navigation /><ServiceStatus navigation /></>)));
  await act(async () => settleQueries(client));
  assert.equal(calls, 1);
  assert.equal(container.querySelectorAll('[data-tone="healthy"]').length, 2);
  assert.equal(container.querySelectorAll('[title="Service status"]').length, 0);
  assert.equal(container.querySelectorAll('[title="Services online"]').length, 0);

  for (mode of ["stalled", "error", "malformed", "healthy"]) {
    await act(async () => { await client.refetchQueries({ queryKey: ["service-health"] }); await settleQueries(client); });
    const healthy = mode === "healthy";
    assert.equal(container.querySelectorAll('[data-tone="healthy"]').length, healthy ? 2 : 0);
    const expected = healthy ? "Services online" : mode === "stalled" ? "Service disruption" : "Status unavailable";
    assert.equal(container.querySelectorAll(`[aria-label="Service status: ${expected}"]`).length, mode === "stalled" ? 4 : 2);
    assert.equal(container.querySelectorAll('[title="Service disruption"]').length, mode === "stalled" ? 2 : 0);
  }
});

for (const offline of [false, true]) {
  const title = offline ? "after offline/online" : "after a physical socket close";
  test(`Home pauses automatic health reads and shares one fallback ${title}`, async t => {
    const client = createTestQueryClient();
    const live = installLiveSocket();
    let requests = 0;
    let online = true;
    if (offline) {
      Object.defineProperty(globalThis.navigator, "onLine", { get: () => online, configurable: true });
      t.after(() => {
        Reflect.deleteProperty(globalThis.navigator, "onLine");
        onlineManager.setOnline(true);
      });
    }
    t.mock.method(globalThis, "fetch", async (input: unknown) => {
      if (input === LIVE_TICKET_PATH) return liveTicket();
      assert.equal(input, "/api/social/health");
      requests++;
      return new Response("unavailable", { status: 503 });
    });
    const container = document.createElement("div");
    container.setAttribute("data-blast-ui", "");
    document.body.append(container);
    const root = createRoot(container);
    const status = () => container.querySelector("output")?.textContent;
    function EmptyList() {
      return <output>{useListsLate() ? "late" : "ready"}</output>;
    }
    t.after(async () => {
      await act(() => root.unmount());
      live.restore();
      client.clear();
      container.remove();
    });
    const render = (multiple: boolean) => act(() => root.render(withQueryClient(client, <>
      <EmptyList />
      {multiple && <><ServiceStatus /><ServiceStatus mobile /><ServiceStatus navigation /></>}
    </>)));
    await render(false);
    await act(() => settleQueries(client));
    assert.equal(requests, 1);
    assert.equal(status(), "late");
    const home = tabMarketStream()!.subscribe({
      pools: [], homeRank: true, expected: null, listener: { state: () => {} },
    });
    await act(async () => {});
    assert.equal(live.sockets.length, 1);
    const [socket] = live.sockets;
    const sample = (checkedAt: number, backend = "healthy") => ({
      checkedAt, backend, sui: { status: "healthy", checkpoint: "10", timestampMs: checkedAt },
    });
    const now = Date.now();
    await act(async () => {
      socket!.emit("hint", {
        type: "hello", home_rank: true, set: true, provenance: {
          network: "mainnet", deployment_fingerprint: "ab".repeat(32), checkpoint: 10,
          timestamp_ms: now, observed_ms: now, lag_ms: 0,
        },
      });
      const { seq } = socket!.sets().at(-1)!;
      socket!.emit("set", { seq, ok: true, held: { pools: [], price_coins: [], presale: null, home_rank: true } });
      socket!.emit("service_health", sample(now));
    });
    await render(true);
    await act(() => settleQueries(client));
    assert.equal(requests, 1, "even an errored bootstrap is not refetched by a new observer");
    assert.equal(status(), "ready");
    assert.ok(container.querySelector('[aria-label="Service status: Services online"]'));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["service-health"], type: "all" });
      await settleQueries(client);
    });
    assert.equal(requests, 1, "programmatic polling also skips disabled queries");
    if (offline) {
      await act(async () => {
        online = false;
        window.dispatchEvent(new window.Event("offline"));
        onlineManager.setOnline(false);
        await settleQueries(client);
      });
      assert.equal(requests, 1, "disabling the transport offline does not fetch with stale HTTP data");
    }
    await act(async () => {
      if (offline) {
        online = true;
        window.dispatchEvent(new window.Event("online"));
        onlineManager.setOnline(true);
      } else {
        socket!.drop();
      }
      await settleQueries(client);
    });
    assert.equal(requests, 2, "one fallback for all observers");
    assert.equal(status(), "ready", "a failed fallback cannot invalidate a recent good sample");
    assert.ok(container.querySelector('[aria-label="Service status: Services online"]'));
    home.stop();
  });
}

test("a disruption says what the user will notice, not a raw state", () => {
  assert.equal(impactLine("healthy", "healthy"), null);
  assert.equal(impactLine("degraded", "healthy"), "Coin lists may be late or empty. Your balances are safe.");
  assert.equal(impactLine("healthy", "stale"), "Trades and balances may update slowly.");
  assert.equal(impactLine("degraded", "stale"), "Coin lists may be late or empty, and trades may confirm slowly.");
});
