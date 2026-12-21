import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { linksFixture } from "./linked-holders.example-data.ts";
import { useWalletTrail } from "./use-wallet-trail.ts";

installTestDom();
const wallet = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const links = linksFixture([], 0);

test("two hops automatically resolve every history and balance, including older pages without a click", async t => {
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
    const targets = address === owner ? first : address === first[9] ? [wallet(older ? 201 : 200)] : [];
    const rows = targets.map(to => ({ from: address, to, coinType: links.coin, amount: "10", checkpoint: 42, timestampMs: 1, digest: "1".repeat(32) }));
    return Response.json({ rows, next: address === first[9] && !older ? "AA+B/" : null });
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
  function Screen({ checkpoint = links.checkpoint }: { checkpoint?: number }) {
    const view = useWalletTrail({ ...links, checkpoint }, [owner], { funding: "0", sent: "2" }, true);
    return <button data-partial={String(view.partial)} disabled={view.loading || view.checking}>
      {view.members.length}/{view.missing}/{String(view.balance)}
    </button>;
  }
  await act(async () => root.render(withQueryClient(client, <Screen />)));
  await waitFor(() => host.textContent === "13/0/12", "automatic continuation", 12_000);
  assert.deepEqual(transfers, new Set([owner, ...first]));
  assert.equal(balances.size, 13);
  assert.equal(host.querySelector("button")!.dataset.partial, "false");
  await act(async () => root.render(withQueryClient(client, <Screen checkpoint={links.checkpoint + 1_000} />)));
  assert.equal(host.textContent, "13/0/12");
  assert.equal(calls.length, 25);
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
    const view = useWalletTrail(links, [owner], { funding: "2", sent: "1" }, true);
    return <span>{[view.tiers.get(earlier), view.missing, view.partial, view.failed, view.loading].join("/")}</span>;
  }
  await act(async () => root.render(withQueryClient(client, <Screen />)));
  await waitFor(() => host.textContent === "-2/0/true/true/false", "settled partial view", 5000);
  assert.equal(calls.filter(query => query === "?direction=first").length, 2);
  assert.equal(calls.length, 4);
});
