import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { linksFixture } from "./linked-holders.example-data.ts";
import { useWalletTrail } from "./use-wallet-trail.ts";

installTestDom();
const wallet = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const links = linksFixture([], 0);

test("one hop loads every direct page and balance without expanding recipients", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const transfers = new Set<string>();
  const balances = new Set<string>();
  const first = Array.from({ length: 10 }, (_, i) => wallet(i + 100));
  const owner = wallet(90);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "https://blast.fun");
    const address = url.pathname.split("/").at(-2)!;
    calls.push(url.href);
    if (url.searchParams.has("coin")) {
      balances.add(address);
      return Response.json({ balance: address === owner ? "0" : "1" });
    }
    transfers.add(address);
    const older = url.searchParams.get("cursor");
    const targets = older ? [wallet(200), wallet(201)] : first;
    const rows = targets.map(to => ({ from: address, to, coinType: links.coin, amount: "10", checkpoint: 42, timestampMs: 1, digest: "1".repeat(32) }));
    return Response.json({ rows, next: !older ? "AA+B/" : null });
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
  function Screen({ checkpoint = links.checkpoint, live = true }: { checkpoint?: number; live?: boolean }) {
    const view = useWalletTrail({ ...links, checkpoint }, [owner], { funding: "0", sent: "1" }, live);
    return <button data-partial={String(view.partial)} disabled={view.loading || view.checking}>
      {view.members.length}/{view.missing}/{String(view.balance)}
    </button>;
  }
  await act(async () => root.render(withQueryClient(client, <Screen />)));
  await waitFor(() => host.textContent === "13/0/12", "automatic continuation", 12_000);
  assert.deepEqual(transfers, new Set([owner]));
  assert.equal(balances.size, 13);
  assert.equal(host.querySelector("button")!.dataset.partial, "false");
  await act(async () => root.render(withQueryClient(client, <Screen checkpoint={links.checkpoint + 1_000} />)));
  assert.equal(host.textContent, "13/0/12");
  assert.equal(calls.length, 15);
  assert.equal(calls.filter(url => url.includes("cursor=AA%2BB%2F")).length, 1);
  await act(async () => root.render(withQueryClient(client, <Screen live={false} />)));
  assert.equal(host.textContent, "1/1/0", "a view that reads nothing live shows nothing live that was read before");
});

test("funders come from the archive, and a cursor cycle is partial rather than an endless scan", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const owner = wallet(90), sender = wallet(91), earlier = wallet(92);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "https://blast.fun");
    const address = url.pathname.split("/").at(-2)!;
    if (url.searchParams.has("coin")) return Response.json({ balance: "0" });
    calls.push(url.search);
    if (url.searchParams.get("direction") === "sent") return Response.json({ rows: [], next: "cycle" });
    return Response.json({ rows: [{ from: address === owner ? sender : earlier, to: address,
      coinType: links.coin, amount: "1", digest: "1".repeat(32), timestampMs: 1, checkpoint: address === owner ? 10 : 9 }], next: null });
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  function Screen() {
    const view = useWalletTrail(links, [owner], { funding: "1", sent: "1" }, true);
    return <span>{[view.tiers.get(sender), view.missing, view.partial, view.failed, view.loading].join("/")}</span>;
  }
  await act(async () => root.render(withQueryClient(client, <Screen />)));
  await waitFor(() => host.textContent === "-1/0/true/true/false", "settled partial view", 5000);
  assert.equal(calls.filter(query => query === "?direction=first").length, 1);
  assert.equal(calls.length, 3);
});

test("the combined total stays visible when it equals the selected group", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { LinkedHolders } = await import("./LinkedHolders.tsx");
  const client = createTestQueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <LinkedHolders links={linksFixture([[0, 1]], 3)} units={{ symbol: "TEST", decimals: 6 }} />)));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Group 1,"]')!.click());
  assert.match(host.textContent!, /All 2 wallets/);
  assert.equal(host.querySelectorAll('[aria-label="Wallets"] li').length, 2);
});

test("reading payments leaves the populated wallet list in place with no visible loading footer", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { LinkedHolders } = await import("./LinkedHolders.tsx");
  const client = createTestQueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const pending = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => pending.promise);
  t.after(async () => {
    await act(async () => root.unmount());
    pending.resolve(Response.json({ rows: [], next: null }));
    host.remove();
    client.clear();
  });
  await act(async () => root.render(withQueryClient(client,
    <LinkedHolders links={linksFixture([[0, 1]], 3)} units={{ symbol: "TEST", decimals: 6, mainnet: true }} />)));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Group 1,"]')!.click());
  const region = host.querySelector('[aria-label="Wallet balances"]')!;
  assert.equal(region.querySelectorAll("li").length, 2);
  assert.ok(region.parentElement?.querySelector('.sr-only[role="status"][aria-label="Checking payments"]'));
  assert.equal(region.parentElement?.querySelector('[aria-busy="true"]:not(.sr-only)'), null);
});

test("a balance that does not answer says nothing; payments that do not answer say so and can be retried", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { LinkedHolders } = await import("./LinkedHolders.tsx");
  const down = (what: "balances" | "payments") => async (input: string) => {
    const balance = new URL(input, "https://blast.fun").searchParams.has("coin");
    if (balance === (what === "balances")) return Response.json({}, { status: 500 });
    return Response.json(balance ? { balance: "1" } : { rows: [], next: null });
  };
  const open = async (what: "balances" | "payments") => {
    const client = createTestQueryClient();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const mock = t.mock.method(globalThis, "fetch", down(what));
    t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
    await act(async () => root.render(withQueryClient(client,
      <LinkedHolders links={linksFixture([[0, 1]], 3)} units={{ symbol: "TEST", decimals: 6, mainnet: true }} />)));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Group 1,"]')!.click());
    const detail = host.querySelector('[aria-label="Wallet balances"]')!.parentElement!;
    await waitFor(() => mock.mock.callCount() > 0 && !detail.querySelector('[role="status"][aria-label^="Checking"]'), what + " settle", 12_000);
    return { text: detail.textContent!, retry: [...detail.querySelectorAll("button")].some(button => button.textContent === "Try again") };
  };
  const balances = await open("balances");
  assert.doesNotMatch(balances.text, /payments couldn’t load/);
  assert.equal(balances.retry, false);
  const payments = await open("payments");
  assert.match(payments.text, /Some payments couldn’t load/);
  assert.equal(payments.retry, true);
});

test("only a complete quiet visit advances unseen history, and the button then opens the last day", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { GroupVisits } = await import("#web/components/social/bonding/GroupVisits.tsx");
  const client = createTestQueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const data = linksFixture([[0, 1]], 3);
  const expected = { network: "mainnet", deployment: "a".repeat(64) } as const;
  const key = ["blast.map-visit.v1", expected.network, expected.deployment, data.coin].join("/");
  const previous = JSON.stringify({ checkpoint: "10", groups: [data.clusters[0]!.members] });
  window.localStorage.setItem(key, previous);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); window.localStorage.removeItem(key); });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_input: string, init: RequestInit) => {
    const { map_checkpoint } = JSON.parse(String(init.body));
    calls.push(map_checkpoint);
    return Response.json({ coin_type: data.coin, after_checkpoint: "10", map_checkpoint,
      first_checkpoint: "11", through_checkpoint: map_checkpoint, status: "covered", next: null,
      gaps: map_checkpoint === "25" ? ["receipt_coverage_missing"] : [],
      events: map_checkpoint === "20" ? [{ kind: "transfer_internal", id: "internal", digest: "x".repeat(44),
        checkpoint: "12", tx_slot: "3", timestamp_ms: "1787000000000", coin_atoms: "10",
        from: data.holders[0]!.address, to: data.holders[1]!.address }] : [] });
  });
  const show = (checkpoint: number) => act(async () => root.render(withQueryClient(client,
    <GroupVisits key={checkpoint} links={{ ...data, checkpoint }} units={{ symbol: "TEST", decimals: 6 }} expected={expected} />)));
  await show(20);
  await waitFor(() => calls.length && host.querySelector("button:enabled")?.textContent === "Since last visit", "unread visit", 2500);
  assert.equal(window.localStorage.getItem(key), previous);
  await show(25);
  await waitFor(() => calls.length === 2 && host.querySelector("button:enabled")?.textContent === "Since last visit", "incomplete visit", 2500);
  assert.equal(window.localStorage.getItem(key), previous);
  await show(30);
  await waitFor(() => host.querySelector("button:enabled")?.textContent === "Last 24 hours", "quiet visit", 2500);
  assert.match(host.querySelector("button")!.getAttribute("aria-label")!, /No changes since your last visit/);
  assert.deepEqual(calls, ["20", "25", "30"], "the day is read only once it is opened");
  assert.equal(JSON.parse(window.localStorage.getItem(key)!).checkpoint, "30");
  window.localStorage.removeItem(key);
  await show(40);
  assert.equal(host.querySelector("button:enabled")?.textContent, "Last 24 hours", "a first visit has the day to look at");
  assert.equal(calls.length, 3);
});

test("a report still loading when the reader turns to the last day never marks the visit as read", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { GroupVisits } = await import("#web/components/social/bonding/GroupVisits.tsx");
  const client = createTestQueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const data = linksFixture([[0, 1]], 3);
  const expected = { network: "mainnet", deployment: "b".repeat(64) } as const;
  const key = ["blast.map-visit.v1", expected.network, expected.deployment, data.coin].join("/");
  const previous = JSON.stringify({ checkpoint: "10", groups: [data.clusters[0]!.members] });
  window.localStorage.setItem(key, previous);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); window.localStorage.removeItem(key); });
  const { PortalHost } = await import("#web/components/ui-libraries/portal.ts");
  const later = Promise.withResolvers<void>();
  const asked: (string | undefined)[] = [];
  t.mock.method(globalThis, "fetch", async (_input: string, init: RequestInit) => {
    const { map_checkpoint, after_checkpoint, before } = JSON.parse(String(init.body));
    if (after_checkpoint === "10") asked.push(before);
    if (before) await later.promise;
    return Response.json({ coin_type: data.coin, after_checkpoint, map_checkpoint, first_checkpoint: String(Number(after_checkpoint) + 1), through_checkpoint: map_checkpoint,
      status: "covered", next: before || after_checkpoint !== "10" ? null : "older", gaps: [],
      events: after_checkpoint === "10" ? [{ kind: "transfer_internal", id: before ?? "first", digest: "x".repeat(44), checkpoint: "12", tx_slot: "3",
        timestamp_ms: "1787000000000", coin_atoms: "10", from: data.holders[0]!.address, to: data.holders[1]!.address }] : [] });
  });
  // The period switch in the dialog comes after the button that opened it.
  const button = (name: string) => [...document.querySelectorAll("button")].filter(item => item.textContent === name).at(-1);
  await act(async () => root.render(withQueryClient(client, <PortalHost value={host}><GroupVisits links={{ ...data, checkpoint: 20 }} units={{ symbol: "TEST", decimals: 6 }} expected={expected} /></PortalHost>)));
  await waitFor(() => button("Since last visit")?.disabled === false, "unread visit", 2500);
  await act(async () => button("Since last visit")!.click());
  await waitFor(() => asked.length === 2, "the next page", 3000);
  await act(async () => button("Last 24 hours")!.click());
  await act(async () => later.resolve());
  await waitFor(() => client.isFetching() === 0, "both reads", 3000);
  assert.equal(window.localStorage.getItem(key), previous, "the reader was looking at the last day");
  await act(async () => button("Since last visit")!.click());
  await waitFor(() => JSON.parse(window.localStorage.getItem(key)!).checkpoint === "20", "read now", 2500);
});

test("a report keeps the end it was read to, and says when the first hours of the day may be missing", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { GroupVisits } = await import("#web/components/social/bonding/GroupVisits.tsx");
  const { PortalHost } = await import("#web/components/ui-libraries/portal.ts");
  const client = createTestQueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const now = Date.now();
  const hour = 3_600_000;
  // No payment in this answer is dated, so the day's start is an estimate.
  const data = { ...linksFixture([[0, 1]], 3), links: [], inflows: [], mediumGroups: [], checkpoint: 900_000, timestampMs: now - hour };
  const expected = { network: "mainnet", deployment: "c".repeat(64) } as const;
  const key = ["blast.map-visit.v1", expected.network, expected.deployment, data.coin].join("/");
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); window.localStorage.removeItem(key); });
  const [from, to] = data.holders.map(holder => holder.address);
  const sent = (id: string, ago: number) => ({ kind: "transfer_internal", id, digest: "x".repeat(44), checkpoint: "899000", tx_slot: "3",
    timestamp_ms: String(now - ago * hour), coin_atoms: "10", from, to });
  let events = [sent("recent", 3)];
  t.mock.method(globalThis, "fetch", async (_input: string, init: RequestInit) => {
    const { map_checkpoint, after_checkpoint } = JSON.parse(String(init.body));
    return Response.json({ coin_type: data.coin, after_checkpoint, map_checkpoint, first_checkpoint: String(Number(after_checkpoint) + 1),
      through_checkpoint: map_checkpoint, status: "covered", next: null, gaps: [], events });
  });
  const show = (links: typeof data) => act(async () => root.render(withQueryClient(client, <PortalHost value={host}><GroupVisits links={links} units={{ symbol: "TEST", decimals: 6 }} expected={expected} /></PortalHost>)));
  await show(data);
  const report = () => document.querySelector("[data-visit-scroll]")?.textContent ?? "";
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  await waitFor(() => /sent within the group/.test(report()), "the day", 2500);
  assert.match(report(), /The first hours may be missing/);
  assert.match(report(), /when this map was read/);
  // The map refreshes behind the open report, which still ends where it did.
  await show({ ...data, checkpoint: 903_000, timestampMs: now });
  assert.match(report(), /when this map was read/);
  // A read that reached an older payment covers the whole day.
  await act(async () => root.render(null));
  client.clear();
  events = [sent("recent", 3), sent("older", 30)];
  await show(data);
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  await waitFor(() => /sent within the group/.test(report()), "the day again", 2500);
  assert.doesNotMatch(report(), /may be missing/);
});
