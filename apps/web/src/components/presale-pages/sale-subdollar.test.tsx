import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { FIXTURE_NOW, fixtureDetail, fixtureId, fixtureMine, fixtureViewer } = await import("../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");
const { markText, raisedAt, raiseGeometry, raiseLabels, saleChartMarks } = await import("./raise-geometry");
const { SideBox } = await import("./SaleAside");
const { FundingMarker } = await import("./RaiseChartPlot");
const { SaleView } = await import("./SaleView");

const text = (html: string) => html.replace(/<style[^>]*>[^<]*<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

/** Meridian (USDC), raising 0.059 of a 0.06 target. The server's two places round the raise up onto the target. */
function almostThere() {
  const base = fixtureDetail("mrdn");
  return {
    ...base,
    presale: { ...base.presale, raised_usd: "0.06", raised_atoms: "59000", target_usd: "0.06", target_atoms: "60000" },
    raise: { points: [[FIXTURE_NOW - 1_000, "0.06", "59000"] satisfies [number, string, string]], markers: [] },
  };
}

// Fails if the sale page or its chart writes a raise that is still short as the target.
test("a raise just under its target never reads as the target on the sale page", () => {
  const detail = almostThere();
  assert.match(text(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)), / 0\.05 USDC of 0\.06 USDC /);
  assert.equal(raiseLabels(detail).label, "Total raised over time: 0.05 USDC of 0.06 USDC");
});

// Fails if the page or chart rounds both quote amounts to the same threshold.
test("a target under half a cent shows exact quote units beside the raise", () => {
  const base = almostThere();
  const detail = {
    ...base, presale: { ...base.presale, raised_usd: "0.00", raised_atoms: "1000", target_usd: "0.00", target_atoms: "4000" },
    raise: { ...base.raise, points: [[FIXTURE_NOW, "0.00", "1000"] satisfies [number, string, string]] },
  };
  assert.match(text(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)), /0\.001 USDC of 0\.004 USDC/);
  const geometry = raiseGeometry(detail, FIXTURE_NOW);
  assert.deepEqual([geometry.total, geometry.target, geometry.now?.v, geometry.line.at(-1)?.v], [0.001, 0.004, 0.001, 0.001]);
  assert.equal(raisedAt(detail.raise.points, FIXTURE_NOW, geometry.quote), 0.001);
  assert.deepEqual(raiseLabels(detail), { label: "Total raised over time: 0.001 USDC of 0.004 USDC", target: "Target 0.004 USDC" });
});

// Fails if a coin-quoted sale's dollar note rounds a small raise to $0.
test("a SUI sale's dollar note under a dollar reads in cents", () => {
  const base = fixtureDetail("drft");
  const detail = { ...base, presale: { ...base.presale, raised_usd: "0.07", raised_atoms: "20000000" } };
  assert.match(text(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)), /≈ \$0\.07 /);
});

// Fails if a thesis or an activity row prints a real commit under a dollar as $0.
test("thesis and activity amounts under a dollar read in cents, and under half a cent as less than a cent", async () => {
  const base = fixtureDetail("mrdn");
  const commit = base.activity.find((item) => item.actor && item.kind !== "presale_claim" && item.amounts)!;
  const detail = {
    ...base,
    theses: [{ ...base.theses[0]!, commit_usd: "0.00", commit_atoms: "4000" }],
    activity: [{ ...commit, amounts: { ...commit.amounts!, usd: "0.06", quote: "60000" } }],
  };
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 503 });
  try {
    await act(async () => root.render(withQueryClient(client,
      <SocialViewerProvider callsign={null} signedIn={false}><SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} /></SocialViewerProvider>,
    )));
    const open = async (name: string) => act(async () => [...container.querySelectorAll<HTMLButtonElement>('#saleTabs [role="tab"]')].find((tab) => tab.textContent === name)!.click());
    await open("Thesis");
    assert.match(container.querySelector("#tabBody")!.textContent!, /<\$0\.01 in/);
    await open("Activity");
    assert.match(container.querySelector("#tabBody")!.textContent!, /\$0\.06/);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    globalThis.fetch = originalFetch;
  }
});

// Fails if the side box rounds a small holding of a trading sale to $0.
test("a trading sale's holding worth under a dollar reads in cents in the side box", () => {
  const base = fixtureDetail("kstl");
  const detail = { ...base, presale: { ...base.presale, price_usd: "0.0000001" } };
  const entry = fixtureViewer()[fixtureId("kstl")]!;
  const queries = createTestQueryClient();
  queries.setQueryData([...queryKeys.me.presaleViewerAll, "mine"], fixtureMine());
  const html = renderToStaticMarkup(withQueryClient(queries,
    <SocialViewerProvider callsign="kaimoreno" signedIn><SideBox detail={detail} entry={entry} now={FIXTURE_NOW} /></SocialViewerProvider>,
  ));
  assert.match(text(html), /Allocation 600K KSTL Current value \$0\.06/);
});

// Fails if a chart marker's tooltip says $0 for a real commit, or names a figure for an unpriced one or for the viewer's own while they hide it.
test("a chart marker's tooltip keeps a tiny commit and leaves an unknown one out", () => {
  const base = fixtureDetail("mrdn");
  const mark = (commit_usd: string | null) => saleChartMarks({
    detail: { ...base, raise: { ...base.raise, markers: [{ ...base.raise.markers[0]!, commit_usd, commit_atoms: "4000", why: "In early" }] } },
    viewerEntry: null, overlays: { mine: false, following: false, big: false, thesis: true }, me: null, viewerCallsign: null,
  })[0]!;
  const tiny = mark("0.00");
  const marker = renderToStaticMarkup(<FundingMarker mark={tiny} hidden={false} showThesis />);
  assert.match(marker, /aria-label="Funding commitment:[^"]*&lt;\$0\.01/);
  assert.doesNotMatch(marker, /data-copy-value/, "a marker explains itself; it copies nothing");
  assert.equal(markText(tiny, false), `${tiny.who} \u00b7 <$0.01 \u00b7 In early`);
  assert.equal(markText(mark(null), false), `${tiny.who} \u00b7 In early`);
  assert.equal(markText(tiny, true), `${tiny.who} \u00b7 Amount hidden \u00b7 In early`);
});
