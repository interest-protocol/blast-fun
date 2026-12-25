import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FIXTURE_NOW, fixtureDetail } = await import("../../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { DesktopCoinRow } = await import("#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx");
const { NEW_LANE } = await import("#web/components/blast-ui/blocks/home/desktop/example-coins.ts");
const { PreviewSale } = await import("./PreviewSale.tsx");

const detail = fixtureDetail("mrdn");
const id = detail.presale.presale_id;
const row = { presale_id: id, lifecycle: "open" } as Parameters<typeof PreviewSale>[0]["row"];
const saleCoin = (backers: number, raise = { raised: "$184K", target: "$250K" }) => ({
  ...NEW_LANE[0]!, activity: undefined, spark: undefined, holders: null, priceUsd: null, marketCap: null, change: null, stats: undefined, progress: 73.7,
  presale: { ...raise, backers, clock: "6h left", allowlisted: true },
});

async function openPreview(t: TestContext, opened: ReturnType<typeof saleCoin>) {
  const client = createTestQueryClient({ queries: { gcTime: Infinity, retry: false } });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const render = (coin: ReturnType<typeof saleCoin>) => act(async () => root.render(withQueryClient(client,
    <DesktopCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} sale={<PreviewSale coin={coin} row={row} nowMs={FIXTURE_NOW} />} />)));
  await render(opened);
  await act(() => container.querySelector(".k-qb")!.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })));
  const card = () => container.querySelector("[data-base-ui-portal]")!;
  return { render, card, lines: () => [...card().querySelectorAll("section")].map((section) => section.children.length) };
}

// Fails if the card asks before it settles, asks twice, gains or loses a line when the read or a new backer lands, or keeps quiet about a lock on the backers' own coins.
test("a sale's preview asks once and fills the room it opened with", async (t) => {
  const asked = t.mock.method(globalThis, "fetch", async () => Response.json({ ...detail, terms: { ...detail.terms, buyer_vesting: { cliff_ms: "0", duration_ms: "15552000000" } } }));
  // A slow machine must not settle the preview before it is looked at, so its clock moves by hand.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { card, lines, render } = await openPreview(t, saleCoin(2));
  assert.equal(asked.mock.callCount(), 0);
  const opened = lines();
  assert.ok(card().querySelector('[data-level="pending"]'));
  for (let ms = 0; ms < 1_000 && !card().querySelector('[data-level="High"]'); ms += 10) await act(async () => t.mock.timers.tick(10));
  assert.deepEqual(lines(), opened);
  assert.match(card().textContent!, /At launchYou vest 6 moPrice vs entry\+12\.4%Pool\$375KTeam25\.0% · lock unknownTop 10 backers11\.3%RiskHigh · team 25\.0%2 backers/);
  await render(saleCoin(3));
  assert.match(card().textContent!, /3 backers/);
  assert.deepEqual(lines(), opened, "a new backer changes the count, never the card's height");
  assert.deepEqual(asked.mock.calls.map(({ arguments: [url] }) => String(url)), [`/api/social/presales/${id}`]);
});

// Fails if a refused read reads as Low, leaves a skeleton running, or draws rows for backers nobody has, or a raise names its coin twice.
test("a sale nobody could read is Unrated, and one with no backers says so in one line", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const { card, lines } = await openPreview(t, saleCoin(0, { raised: "0\u00a0SUI", target: "20K\u00a0SUI" }));
  await waitFor(() => card().querySelector('b[data-level="Unrated"]'), "an unrated sale", 3_000);
  assert.match(card().textContent!, /Raised0 of 20K\u00a0SUI · 73%/);
  assert.match(card().textContent!, /Price vs entryUnknownPoolUnknownTeamUnknownRiskUnratedNo backers yet$/);
  assert.equal(lines().at(-1), 1);
});
