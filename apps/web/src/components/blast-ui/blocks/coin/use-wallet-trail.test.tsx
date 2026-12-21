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
  function Screen({ checkpoint = links.checkpoint }: { checkpoint?: number }) {
    const view = useWalletTrail({ ...links, checkpoint }, [owner], { funding: "0", sent: "1" }, true);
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
  assert.match(host.textContent!, /All wallets/);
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

test("only a complete quiet visit disables the activity button and advances unseen history", async t => {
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
  await waitFor(() => host.querySelector("button:disabled")?.textContent === "No changes", "quiet visit", 2500);
  assert.deepEqual(calls, ["20", "25", "30"]);
  assert.equal(JSON.parse(window.localStorage.getItem(key)!).checkpoint, "30");
});
