import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { CoinDistributions, DistributionTransfer } from "@blast/core/modules/launchpad-contract/distributions.ts";
import { CurrentHolderMap, DistributionMap } from "./DistributionMap.tsx";
import { distributionView, share } from "./distribution-model.ts";
import { HoldersMapSwitch } from "./LinkedWallets.tsx";
import { linkedMaps } from "./linked-maps-code.ts";

installTestDom();
const address = (i: number) => "0x" + i.toString(16).padStart(64, "0");
const tx = (checkpoint: number, start: number, count: number): DistributionTransfer => ({
  checkpoint, txSlot: 2, timestampMs: 1790235049000, digest: null, zeroAddressAmount: 0n,
  recipients: Array.from({ length: count }, (_, i) => ({ address: address(i + start), amount: 2n })),
});
const sample: CoinDistributions = {
  coin: "0x9::c::C", checkpoint: 100, timestampMs: 1790235050000, originalSupply: 1000n, liveSupply: 850n,
  coverage: { status: "bounded", reason: null, holdersChecked: 5, changesPerHolder: 64, firstCheckpoint: 1, lastCheckpoint: 80 },
  positions: Array.from({ length: 7 }, (_, i) => ({ address: address(i + 1), service: null, balance: i === 6 ? 0n : 5n })),
  sources: [
    { address: address(111), balance: 0n, transfers: [{ ...tx(5, 1, 5), zeroAddressAmount: 3n }, tx(6, 1, 5)] },
    { address: address(222), balance: 5n, transfers: [tx(7, 3, 5)] },
  ],
};
const units = { symbol: "C", decimals: 0 };
function render(snapshot: CoinDistributions) {
  return new JSDOM(renderToStaticMarkup(<DistributionMap snapshot={snapshot} units={units} dev={null} />)).window.document;
}

test("repeat sends and overlapping sources never add another balance", () => {
  const view = distributionView(sample);
  assert.equal(view.held, 30n);
  assert.equal(view.received, 30n);
  assert.equal(view.repeat, 5);
  assert.equal(view.zero, 3n);
  assert.equal(view.recipients.length, 7);
  assert.equal(view.holders, 6);
  assert.equal(view.recipients.find(r => r.address === address(3))?.receipts.length, 3);
  assert.equal(distributionView(sample, address(111)).held, 25n);
  assert.equal(distributionView(sample, address(222)).held, 20n);
  assert.equal(distributionView(sample, address(222)).received, 10n);
});

test("a missing or tiny denominator cannot create a zero exposure claim", () => {
  assert.equal(share(1n, null), "—");
  assert.equal(share(1n, 0n), "—");
  assert.equal(share(1n, 200_000n), "<0.01%");
});

test("the selected recipient omits checkpoint metadata", () => {
  const doc = render(sample);
  assert.match(doc.body.textContent!, /3% held by 6 recipients/);
  assert.doesNotMatch(doc.body.textContent!, /Checkpoint|slot 2/);
  assert.match(doc.body.textContent!, /Excluded 0.3%/);
  assert.equal(doc.querySelectorAll('select[aria-label="Recipient"] option').length, 7);
  assert.equal(doc.querySelectorAll("svg g[data-empty]").length, 1);
});

test("presales with missing history and bounded samples with no hits are distinct", () => {
  const empty = { ...sample, sources: [], positions: [] };
  assert.match(render(empty).body.textContent!, /No distributions in the sampled history/);
  const uncovered = { ...empty, coverage: { ...sample.coverage, status: "unavailable" as const } };
  assert.match(render(uncovered).body.textContent!, /unavailable/);
  assert.doesNotMatch(render(uncovered).body.textContent!, /0%/);
  assert.match(render({ ...sample, coverage: { ...sample.coverage, status: "partial" } }).body.textContent!, /Partial history/);
});

test("an uncovered ownership read still offers independent distribution evidence", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const read = { links: null, updatedAt: null, failed: false, pending: false, retry() {}, uncovered: true,
    distributions: { coin: sample.coin, snapshot: sample, pending: false, failed: false, retry() {}, active: false } };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host), client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  await linkedMaps.load();
  await act(async () => root.render(withQueryClient(client, <HoldersMapSwitch view="map" onView={() => {}} units={units} read={read}>
    List
  </HoldersMapSwitch>)));
  assert.match(host.textContent!, /3% held by 6 recipients/);
  assert.match(host.textContent!, /Distributions/);
});

test("service holdings and their receipts are separately inspectable, outside wallet totals", () => {
  const withService = { ...sample, positions: sample.positions.map((row, i) => i === 2
    ? { ...row, service: { name: "Listed partner", kind: "router" as const } } : row) };
  const view = distributionView(withService);
  assert.equal(view.held, 25n);
  assert.equal(view.received, 24n);
  assert.equal(view.services.length, 1);
  assert.equal(view.services[0]?.receipts.length, 3);
  assert.equal(view.services[0]?.balance, 5n);
  const doc = render(withService);
  assert.match(doc.body.textContent!, /1 listed service excluded · 0.5% held/);
  assert.match(doc.body.textContent!, /Listed partner/);
});

test("only the picked wallet changes, including across live refreshes", async t => {

  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { confirmedNameQuery } = await import("../leaderboard/name-query.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  for (const n of [1, 2, 3, 4, 5, 6, 7, 111, 222]) client.setQueryData(confirmedNameQuery(address(n)).queryKey, "wallet" + n + ".sui");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  const mount = (snapshot: CoinDistributions) => act(async () =>
    root.render(withQueryClient(client, <DistributionMap units={units} dev={null} snapshot={snapshot} />)));
  await mount(sample);
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="Recipient"]')!;
  const choose = async (control: HTMLSelectElement, value: string) => {
    await act(async () => {
      control.value = value;
      control.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  };
  await mount({ ...sample, positions: sample.positions.map((r, i) => i === 6 ? { ...r, balance: 50n } : r) });
  assert.equal(select.value, address(1), "unchanged before the first click");
  const zoom = host.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;
  await act(async () => zoom.click());
  await waitFor(() => host.querySelector("svg[data-zoomed]") !== null, "the map zooms in");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Fit the map"]')!.click());
  await waitFor(() => host.querySelector("svg[data-zoomed]") === null, "the map fits again");
  await choose(select, address(3));
  assert.match(host.textContent!, /wallet3.sui/);
  assert.match(host.textContent!, /3 transfers/);
  await mount({ ...sample, positions: sample.positions.map((r, i) => i === 4 ? { ...r, balance: 100n } : r) });
  assert.equal(select.value, address(3));
  await choose(select, address(1));
  await mount({ ...sample, sources: sample.sources.slice(1), positions: sample.positions.slice(2) });
  assert.match(host.textContent!, /missing from the new sample/);
  assert.doesNotMatch(host.textContent!, /wallet3.sui/);
  await mount(sample);
  await choose(host.querySelector<HTMLSelectElement>('select[aria-label="Distribution source"]')!, address(111));
  await mount({ ...sample, sources: sample.sources.slice(1), positions: sample.positions.slice(2) });
  assert.match(host.textContent!, /source is missing/);
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  assert.match(host.textContent!, /wallet3.sui/);
});

test("the balance map waits for both explicit not-found responses", () => {
  const sources = { coin: sample.coin, snapshot: null, pending: false, failed: false, retry() {} };
  const missing = { links: null, updatedAt: null, failed: false, pending: false, retry() {}, uncovered: true, distributions: sources };
  function visible(read: typeof missing) {
    return renderToStaticMarkup(<HoldersMapSwitch view="map" onView={() => {}} units={units} read={read}
      balances={<p>Balance sample</p>}>List</HoldersMapSwitch>).includes("Balance sample");
  }
  assert.ok(visible(missing));
  assert.ok(!visible({ ...missing, failed: true }));
  assert.ok(!visible({ ...missing, uncovered: false, pending: true }));
  assert.ok(!visible({ ...missing, distributions: { ...sources, pending: true } }));
  assert.ok(!visible({ ...missing, distributions: { ...sources, failed: true } }));
});

test("balance bubbles separate grouped profiles from addresses without invented links or receipts", () => {
  const base = { balance: "80000", value_usd: null, share_bps: 250 };
  const wallet = { ...base, actor: { type: "address", address: address(5), short: "0x5" } };
  const person = { ...base, actor: { type: "account", callsign: "member", display_name: "Member", path: "/@member" } };
  const router = { ...wallet, service: { name: "Router", kind: "router" } };
  function inspect(rows: unknown[]) {
    const doc = new JSDOM(renderToStaticMarkup(<CurrentHolderMap units={units} holders={rows as Parameters<typeof CurrentHolderMap>[0]["holders"]} />)).window.document;
    assert.equal(doc.querySelectorAll("select option").length, 1);
    assert.doesNotMatch(doc.body.textContent!, /Router|Received|Open receipt|linked wallets/i);
    assert.match(doc.body.textContent!, /history is unavailable/);
    return doc;
  }
  const profile = inspect([router, person]);
  assert.match(profile.querySelector("svg title")?.textContent ?? "", /Member · 2.5%/);
  assert.equal(profile.querySelector('a')?.getAttribute("href"), "/@member");
  assert.doesNotMatch(profile.body.innerHTML, /\/wallet\//);
  // Fails if the map says of the viewer's own wallet what they hide.
  const mine = renderToStaticMarkup(<CurrentHolderMap units={units} hides={who => who === "member"} holders={[person, { ...wallet, share_bps: 700 }] as never} />);
  assert.doesNotMatch(mine, /2\.5%|80K|80,000/);
  assert.match(mine, /Member · ••••/);
  assert.match(mine, /7%/, "everybody else's stand");
  const large = inspect([{ ...wallet, share_bps: 1489 }]);
  assert.match(large.querySelector("svg title")?.textContent ?? "", /14\.8%/);
  assert.match(large.querySelector("option")?.textContent ?? "", /14\.8%/);
  assert.equal(large.querySelector("dl > div:last-child dd")?.textContent, "14.8%");
  const direct = inspect([{ ...wallet, share_bps: null }]);
  assert.equal(direct.querySelector('a')?.getAttribute("href"), "/wallet/" + address(5));
  assert.doesNotMatch(direct.body.textContent!, /0%/);
  assert.match(renderToStaticMarkup(<CurrentHolderMap units={units} holders={[]} />), /No current holders/);
});

test("empty distribution samples do not send a trader away from the links view", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  await linkedMaps.load();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const show = async (snapshot: CoinDistributions) => {
    const read = { links: null, updatedAt: null, failed: false, pending: true, retry() {},
      distributions: { coin: sample.coin, snapshot, pending: false, failed: false, retry() {} } };
    await act(async () => root.render(<HoldersMapSwitch view="map" onView={() => {}} units={units}
      read={read} activity={<button>Since last visit</button>}>List</HoldersMapSwitch>));
    assert.match(container.textContent!, /Since last visit/);
  };
  await show({ ...sample, sources: [], positions: [] });
  assert.doesNotMatch(container.textContent!, /Distributions/);
  await show(sample);
  assert.match(container.textContent!, /Distributions/);
});

test("a map's first drawing already has its words", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const before = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!;
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 1_000 });
  const client = createTestQueryClient();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    Object.defineProperty(Element.prototype, "clientWidth", before);
  });
  await act(async () => root.render(withQueryClient(client, <DistributionMap snapshot={sample} units={units} dev={null} />)));
  assert.ok(host.querySelectorAll("[data-label][data-shown]").length > 0);
});
