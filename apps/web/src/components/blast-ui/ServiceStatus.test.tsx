import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { ServiceStatus } from "./ServiceStatus";
import { serviceHealthSchema } from "@blast/core/modules/service-health/contracts.ts";
import { connectionLabels, impactLine, type PriceStatus, type HealthRead } from "./service-status.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

// Use the same query in both responsive instances, as the real shell does.
test("Persistent status dots share a probe and recover independently of layout", async (t) => {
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
  assert.equal(container.querySelectorAll('[data-tone="healthy"]').length, 4);
  assert.equal(container.querySelectorAll('[title="Service status"]').length, 4);
  assert.equal(container.querySelectorAll('[title="Services online"]').length, 0);

  for (mode of ["stalled", "error", "malformed", "healthy"]) {
    await act(async () => { await client.refetchQueries({ queryKey: ["service-health"] }); await settleQueries(client); });
    const healthy = mode === "healthy";
    assert.equal(container.querySelectorAll('[data-tone="healthy"]').length, healthy ? 4 : 0);
    const expected = healthy ? "Services online" : mode === "stalled" ? "Service disruption" : "Status unavailable";
    assert.equal(container.querySelectorAll(`[aria-label="Service status: ${expected}"]`).length, 4);
    assert.equal(container.querySelectorAll('[title="Service disruption"]').length, 0);
  }
});

test("the rail keeps the same target when the service check fails", async (t) => {
  const client = createTestQueryClient();
  let ok = true;
  t.mock.method(globalThis, "fetch", async () => ok
    ? Response.json({ checkedAt: Date.now(), backend: "healthy", sui: { status: "healthy", checkpoint: "1", timestampMs: Date.now() } })
    : new Response("unavailable", { status: 503 }));
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <ServiceStatus />)));
  await act(async () => settleQueries(client));
  const trigger = () => container.querySelector("button");
  const original = trigger();
  assert.equal(original?.getAttribute("aria-label"), "Service status: Services online");
  ok = false;
  await act(async () => { await client.refetchQueries({ queryKey: ["service-health"] }); await settleQueries(client); });
  assert.equal(trigger()?.getAttribute("aria-label"), "Service status: Status unavailable");
  assert.equal(trigger(), original);
  assert.equal(trigger()?.textContent, "?");
});

test("a disruption says what the user will notice, not a raw state", () => {
  assert.equal(impactLine("healthy", "healthy"), null);
  assert.equal(impactLine("degraded", "healthy"), "Coin lists may be late or empty. Your balances are safe.");
  assert.equal(impactLine("healthy", "stale"), "Trades and balances may update slowly.");
  assert.equal(impactLine("degraded", "stale"), "Coin lists may be late or empty, and trades may confirm slowly.");
});

test("a healthy connection reads as the trip it measured, a hurt one as the fault", () => {
  const sui = { status: "healthy" as const, checkpoint: "9007199254740993", timestampMs: 1 };
  const health = { checkedAt: 1, backend: "healthy" as const, sui, latencyMs: { backend: 24, sui: 41 }, readMs: 180 };
  assert.deepEqual(connectionLabels(null), { you: "Checking\u2026", backend: "Checking\u2026", sui: "Checking\u2026" });
  assert.deepEqual(connectionLabels(health), { you: "180 ms", backend: "24 ms", sui: "41 ms" });

  // Past a second the digits turn into seconds, on every row.
  assert.deepEqual(connectionLabels({ ...health, latencyMs: { backend: 999, sui: 2_874 }, readMs: 1_000 }),
    { you: "1.0 s", backend: "999 ms", sui: "2.9 s" });

  // An older server sends no trips at all: the rows fall back to the word, and only the reader's own trip stays.
  const olderAnswer = { checkedAt: 1, backend: "healthy", sui };
  const parsed = serviceHealthSchema.parse(olderAnswer);
  assert.deepEqual(parsed.latencyMs, { backend: null, sui: null });

  // One spoiled trip costs only its own row, never its sibling's measurement.
  assert.deepEqual(serviceHealthSchema.parse({ ...olderAnswer, latencyMs: { backend: 24, sui: "soon" } }).latencyMs,
    { backend: 24, sui: null });
  assert.deepEqual(connectionLabels({ ...parsed, readMs: 180 }), { you: "180 ms", backend: "Online", sui: "Online" });

  assert.deepEqual(connectionLabels({
    ...health, backend: "degraded", sui: { status: "stale", checkpoint: null, timestampMs: null },
  }), { you: "180 ms", backend: "Degraded", sui: "Delayed" });
});

/**
 * The whole path a row's value travels: the poll, the schema, this browser's own
 * trip, and the label. The popover's markup is the one step left out — base-ui
 * opens its popup on a trusted pointer sequence, which the test DOM cannot make,
 * so the rows themselves are read in the live check on the PR.
 */
test("a poll's answer becomes the three values a row shows", async (t) => {
  const client = createTestQueryClient();
  t.mock.method(globalThis, "fetch", async () => Response.json({
    checkedAt: Date.now(), backend: "healthy",
    sui: { status: "healthy", checkpoint: "9007199254740993", timestampMs: Date.now() },
    latencyMs: { backend: 24, sui: 41 },
  }));
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <ServiceStatus navigation />)));
  await act(async () => settleQueries(client));

  const answer = client.getQueryData<HealthRead>(["service-health"]);
  assert.notEqual(answer, undefined);
  const rows = connectionLabels(answer ?? null);
  assert.equal(rows.backend, "24 ms");
  assert.equal(rows.sui, "41 ms");
  assert.match(rows.you, /^\d+ ms$/, "the reader's own trip is measured here, not sent by the server");
});

test("the status dot alone reflects delayed prices independently of the services check", async (t) => {
  const client = createTestQueryClient();
  let ok = true;
  t.mock.method(globalThis, "fetch", async () => ok
    ? Response.json({ checkedAt: Date.now(), backend: "healthy", sui: { status: "healthy", checkpoint: "1", timestampMs: Date.now() } })
    : new Response(null, { status: 401 }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  async function show(prices: PriceStatus) {
    await act(async () => root.render(withQueryClient(client, <ServiceStatus prices={prices} />)));
    await act(async () => settleQueries(client));
    return container.querySelector("button")!;
  }
  const original = await show("Live");
  for (const prices of ["Reconnecting", "Syncing", "Partial", "Last available"] as const) {
    const trigger = await show(prices);
    assert.equal(trigger, original);
    assert.ok(trigger.querySelector('[data-tone="degraded"]'), prices);
    assert.match(trigger.getAttribute("aria-label")!, /prices may be delayed|last available launches/i);
    assert.equal(container.textContent, "!");
  }
  assert.ok((await show("Recovered")).querySelector('[data-tone="healthy"]'));
  assert.equal(await show("Live"), original);
  ok = false;
  await act(async () => { await client.refetchQueries({ queryKey: ["service-health"] }); await settleQueries(client); });
  assert.ok((await show("Reconnecting")).querySelector('[data-tone="degraded"]'));
  assert.ok((await show("Live")).querySelector('[data-tone="unknown"]'), "price recovery cannot clear a failed service check");
});
