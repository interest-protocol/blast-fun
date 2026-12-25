import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { presaleDetailQuery } from "#web/components/social/queries.ts";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { TeamVestingRow } from "./SaleFacts";
import { SaleView } from "./SaleView";
import { SaleSkeleton } from "./SaleLoading";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

const base = fixtureDetail("mrdn");

test("each phase leads with its own words, and trading is the coin page", () => {
  const says = (phase: "pending" | "open" | "closed" | "funded" | "cancelled" | "trading", over: Partial<typeof base.presale> = {}) => {
    const document = new JSDOM(renderToStaticMarkup(<SaleView detail={{ ...base, presale: { ...base.presale, ...over, phase } }} nowMs={FIXTURE_NOW} viewerEntry={null} />)).window.document;
    return [document.querySelector(".answer h2")?.textContent ?? null, document.querySelector("[data-coin-identity]") !== null];
  };
  const full = { raised_atoms: base.presale.target_atoms };
  assert.deepEqual([says("pending"), says("open"), says("closed", full), says("funded", full), says("closed"), says("cancelled"), says("trading", full)], [
    ["Opens soon", true], ["You can buy", true], ["Launching soon", true], ["Launching soon", true], ["Target missed", true], ["Target missed", true], [null, true],
  ]);
});

test("only confirmed sales reserve the board while holdings wait for lifecycle data", () => {
  const sale = new JSDOM(renderToStaticMarkup(<SaleSkeleton />)).window.document;
  assert.ok(sale.querySelector('[aria-busy="true"][data-shell-aside="wide"]'));
  assert.equal(sale.querySelector("[data-page-return]"), null, "a cold load has no confirmed destination yet");
  const listed = new JSDOM(renderToStaticMarkup(<SaleSkeleton listed />)).window.document;
  assert.equal(listed.querySelector("[data-page-return]"), null);
  assert.ok(sale.querySelector(".sale-head h1"));
  assert.equal(sale.querySelector("[data-sale-content]"), null);
  const known = new JSDOM(renderToStaticMarkup(<SaleSkeleton listed={false} />)).window.document;
  assert.deepEqual([...known.querySelectorAll("[data-sale-content] .line dt, [data-sale-content] .rows > div > span:first-child")].map((name) => name.textContent),
    ["Market cap you buy at", "Trading starts at", "Risk", "Where coins and money go", "Details"]);
  assert.ok(known.querySelector(".m-commitbar button:disabled"));
  const portfolio = new JSDOM(renderToStaticMarkup(<PendingPanel label="Loading your holdings" />)).window.document;
  const pending = portfolio.querySelector('[role="status"][aria-label="Loading your holdings"]');
  assert.equal(pending?.getAttribute("aria-busy"), "true");
  assert.equal(portfolio.querySelector("ol > li, button, a"), null);
});

// Fails if the sale page loses its Risk before launch, or a sale that refunds everyone is still judged on a launch it will not have.
test("a sale shows its Risk, and the reason the figures above do not say, until it is cancelled or ends below its target", () => {
  const risk = (phase: "open" | "closed" | "cancelled") => [...new JSDOM(renderToStaticMarkup(<SaleView detail={{ ...base, presale: { ...base.presale, phase } }} nowMs={FIXTURE_NOW} viewerEntry={null} />))
    .window.document.querySelectorAll("button[aria-expanded]")].find((row) => row.textContent!.startsWith("Risk"))?.textContent ?? null;
  assert.deepEqual([risk("open"), risk("closed"), risk("cancelled")], ["Risk High · team 25.0%", null, null]);
});

test("unlock loading and failure come from the shared request", () => {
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
    assert.equal(document.querySelector("button")?.textContent ?? null, failed ? "Try again" : null);
    queries.clear();
  }
});

test("a sale whose target nobody read says how full it is nowhere, and never as zero", () => {
  const html = renderToStaticMarkup(<SaleView detail={{ ...base, presale: { ...base.presale, target_usd: null, target_atoms: "0" } }} nowMs={FIXTURE_NOW} viewerEntry={null} />);
  assert.doesNotMatch(html, /% full|role="progressbar"/);
});
