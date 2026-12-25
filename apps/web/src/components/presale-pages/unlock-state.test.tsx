import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { presaleDetailQuery } from "#web/components/social/queries.ts";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { SaleView, TeamVestingRow } from "./SaleView";
import { SaleSkeleton } from "./SaleLoading";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

const base = fixtureDetail("mrdn");

test("the state line speaks only when the figures cannot, and trading is the coin page with no unfinished tail", () => {
  const lines = new Map<string, string>();
  for (const phase of ["pending", "open", "closed", "funded", "cancelled", "trading"] as const) {
    const detail = { ...base, presale: { ...base.presale, phase } };
    const document = new JSDOM(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)).window.document;
    const notice = document.querySelector(".sale-notice");
    if (phase === "trading") {
      assert.equal(notice, null, "a trading coin has no presale state line");
      assert.ok(document.querySelector("[data-coin-identity]"), "trading is drawn as the Coin board");
      continue;
    }
    assert.equal(notice?.getAttribute("role"), "status", phase);
    assert.doesNotMatch(notice!.textContent!, /Unlocks/, phase);
    lines.set(phase, notice!.textContent!);
  }
  assert.deepEqual(Object.fromEntries(lines), {
    pending: "",
    open: "",
    closed: "The result settles on chain shortly.",
    funded: "Claims open when trading starts.",
    cancelled: "The target was missed. Everyone can claim a full refund.",
  });
});

test("a running sale's milestone reaches screen readers alone; the bar shows it to everyone else", () => {
  const notice = (fill_bps: number, raised_atoms: string) => {
    const detail = { ...base, presale: { ...base.presale, fill_bps, raised_atoms, raised_usd: String(Number(raised_atoms) / 1e6) } };
    const line = new JSDOM(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)).window.document.querySelector(".sale-notice")!;
    return { text: line.textContent, hidden: line.classList.contains("sr-only") };
  };
  assert.deepEqual(notice(9_992, "249800000000"), { text: "", hidden: true });
  assert.deepEqual(notice(16_400, "410000000000"), { text: "Oversubscribed", hidden: true });
});

test("only confirmed sales reserve the board while holdings wait for lifecycle data", () => {
  const sale = new JSDOM(renderToStaticMarkup(<SaleSkeleton />)).window.document;
  assert.ok(sale.querySelector('[aria-busy="true"][data-shell-aside="wide"]'));
  assert.equal(sale.querySelector("[data-page-return]"), null, "a cold load has no confirmed destination yet");
  const listed = new JSDOM(renderToStaticMarkup(<SaleSkeleton listed />)).window.document;
  assert.equal(listed.querySelector("[data-page-return]"), null);
  assert.ok(sale.querySelector(".sale-head h1"));
  assert.equal(sale.querySelector("[data-sale-content], .sale-raise"), null);
  const known = new JSDOM(renderToStaticMarkup(<SaleSkeleton listed={false} />)).window.document;
  assert.equal(known.querySelectorAll(".sale-raise .sale-facts > span").length, 2);
  assert.ok(known.querySelector(".sale-raise .sale-raise-time"));
  const portfolio = new JSDOM(renderToStaticMarkup(<PendingPanel label="Loading your holdings" />)).window.document;
  const pending = portfolio.querySelector('[role="status"][aria-label="Loading your holdings"]');
  assert.equal(pending?.getAttribute("aria-busy"), "true");
  assert.equal(portfolio.querySelector("ol > li, button, a"), null);
});

// Fails if the sale page loses its Risk before launch, or a sale that refunds everyone is still judged on a launch it will not have.
test("a sale shows its Risk until it is cancelled or ends below its target", () => {
  const card = (phase: "open" | "closed" | "cancelled") => new JSDOM(renderToStaticMarkup(<SaleView detail={{ ...base, presale: { ...base.presale, phase } }} nowMs={FIXTURE_NOW} viewerEntry={null} />))
    .window.document.querySelector('[aria-labelledby="coin-checks"]');
  assert.match(card("open")!.textContent!, /^High risk.*Launch vs entry\+12\.4%.*Top backer.*Team25\.0%.*Pool at launch\$375K/);
  assert.deepEqual([card("closed"), card("cancelled")], [null, null]);
});

test("a prelaunch allocation without indexed vesting does not promise a future schedule", () => {
  const detail = {
    ...base,
    team_vesting: null,
    terms: { ...base.terms!, supply: { ...base.terms!.supply, recipients: base.terms!.supply.recipients.map((recipient) => ({ ...recipient, vesting: null })) } },
  };
  const document = new JSDOM(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)).window.document;
  assert.equal(document.querySelector('.sale-card .kv [role="status"]')?.textContent, "Not confirmed yet");
  assert.doesNotMatch(document.body.textContent ?? "", /Schedule set at trading launch|Set at launch/);
  assert.equal(document.querySelector('.vest-viz'), null);
});

test("unlock loading and failure come from the shared request; neither renders an empty chart", () => {
  const detail = { ...base, terms: null, team_vesting: null };
  for (const failed of [false, true]) {
    const queries = createTestQueryClient();
    const key = presaleDetailQuery(detail.presale.presale_id).queryKey;
    queries.setQueryData(key, detail);
    queries.getQueryCache().find({ queryKey: key })!.setState(failed
      ? { status: "error", fetchStatus: "idle", error: new Error("Network failed") }
      : { status: "success", fetchStatus: "fetching" });
    const document = new JSDOM(renderToStaticMarkup(withQueryClient(queries, <dl><TeamVestingRow detail={detail} /></dl>))).window.document;
    const status = document.querySelector('[role="alert"], [role="status"]')!;
    if (failed) assert.equal(status.textContent, "Couldn’t load");
    else {
      assert.ok(status.querySelector('[aria-hidden="true"].text'), "pending schedule uses the shared skeleton");
      assert.doesNotMatch(status.textContent!, /Loading/);
    }
    assert.equal(document.querySelector(".vest-viz"), null);
    assert.equal(document.querySelector("button")?.textContent ?? null, failed ? "Try again" : null);
    queries.clear();
  }
});

test("missing USD data differs from a known zero in the main card", () => {
  for (const raised_usd of [null, "0"]) {
    // A known zero has no raw units either: `0` beside raw units is a real amount under half a cent.
    const raised_atoms = raised_usd === null ? base.presale.raised_atoms : "0";
    const detail = { ...base, presale: { ...base.presale, raised_usd, raised_atoms, target_usd: null } };
    const document = new JSDOM(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)).window.document;
    const figure = document.querySelector(".sale-raise .sale-raised");
    assert.equal(figure?.querySelector("b")?.textContent, raised_usd === null ? "Unavailable" : "0 USDC");
    assert.equal(figure?.querySelector("span.num")?.textContent, "of Unavailable");
  }
});
