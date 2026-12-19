import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { row } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { useHistoryNames, useVestingNames } = await import("./use-vesting-names.ts");

test("visible names survive cache expiry, then drop on an unsuccessful refresh", async t => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.createElement("div");
  const root = createRoot(host);
  const rows = [1, 2, 3, 4].map(n => ({ ...row, schedule_id: String(n), created_timestamp_ms: "123" }));
  const suiKey = [...queryKeys.suiName(row.beneficiary), "confirmed"];
  client.setQueryData(suiKey, "nova.sui");
  const callsign = { callsign: "nova", avatarUrl: null };
  let fail = false;
  const read = t.mock.method(globalThis, "fetch", async () => fail ? new Response(null, { status: 503 }) :
    Response.json({ [row.creator + ":123"]: callsign, [row.beneficiary + ":123"]: null }));
  const observer = globalThis.IntersectionObserver;
  // With no observer, all mounted schedules are visible.
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.IntersectionObserver = observer;
    client.clear();
  });
  function Probe() {
    const { observe, name } = useVestingNames(rows);
    return <>{rows.map(item => <div key={item.schedule_id} data-stat={item.schedule_id} ref={observe}>
      {name(item, item.creator!)} → {name(item, item.beneficiary)}
    </div>)}</>;
  }
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  await act(async () => settleQueries(client));
  assert.equal(read.mock.callCount(), 1);
  assert.equal(host.firstChild!.textContent, "@nova → nova.sui");
  await act(async () => {
    for (const query of client.getQueryCache().getAll())
      client.setQueryData(query.queryKey, query.state.data, { updatedAt: Date.now() - 901_000 });
    await settleQueries(client);
  });
  assert.equal(host.firstChild!.textContent, "@nova → nova.sui");
  fail = true;
  client.setQueryData([...queryKeys.suiName(row.creator!), "confirmed"], null);
  await act(async () => {
    await client.refetchQueries({ queryKey: ["vesting", "public-names"] });
    await settleQueries(client);
  });
  assert.equal(host.firstChild!.textContent, " → nova.sui");
});

test("History asks for the other person as they were at the event, and never for your own wallet", async t => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const host = document.createElement("div");
  const root = createRoot(host);
  const me = row.beneficiary;
  const other = row.creator!;
  const event: VestingHistoryEvent = {
    event_id: "2:1:0", kind: "created", timestamp_ms: "456", digest: "digest", schedule_id: row.schedule_id, presale_id: null,
    coin_type: row.coin_type, coin_symbol: "NOVA", coin_decimals: 6, coin_icon_url: null, beneficiary: me, creator: other,
    refund_recipient: null, total: "1", amount: null, refunded: null, released: null,
  };
  const events = [event, { ...event, event_id: "1:1:0", kind: "claimed" as const, amount: "1", released: "1" }];
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    asked.push(String(url) + String(init?.body ?? ""));
    return Response.json({ [other + ":456"]: { callsign: "nova", avatarUrl: null } });
  });
  const observer = globalThis.IntersectionObserver;
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.IntersectionObserver = observer;
    client.clear();
  });
  function Probe() {
    const { observe, name } = useHistoryNames(events, me);
    return <>{events.map(item => <div key={item.event_id} data-stat={item.event_id} ref={observe}>{name(item, other)}</div>)}</>;
  }
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  await act(async () => settleQueries(client));
  assert.equal(host.firstChild!.textContent, "@nova");
  assert.equal(asked.length, 1);
  assert.ok(decodeURIComponent(asked[0]!).includes(other));
  assert.ok(!decodeURIComponent(asked[0]!).includes(me));
});
