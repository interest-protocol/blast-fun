import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
// The page calls this hook once per draw of its own body: a stub counts SaleView's renders.
const draws = { page: 0 };
(globalThis as unknown as { saleViewDraws: typeof draws }).saleViewDraws = draws;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "#web/components/blast-ui/use-tabbar-autohide.ts") {
      return { url: `data:text/javascript,${encodeURIComponent("export function useTabBarAutoHide() { globalThis.saleViewDraws.page += 1; }")}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { Profiler, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { fixtureDetail, FIXTURE_NOW } = await import("../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");
const { inApp } = await import("../../../test/fixtures/presale-pages/sale-page.ts");
const { SaleView } = await import("./SaleView");
const { SaleAside } = await import("./SaleAside");
hooks.deregister();

const SECOND = 1_000;
const HOUR = 3_600 * SECOND;

/** Meridian (open), ending `endsInMs` after the fixture's clock. */
function openSale(endsInMs: number): SocialPresaleDetail {
  const detail = fixtureDetail("mrdn");
  return { ...detail, presale: { ...detail.presale, end_ms: FIXTURE_NOW + endsInMs } };
}

async function mountSale(t: TestContext, over: Partial<SocialPresaleDetail>) {
  const detail = { ...fixtureDetail("mrdn"), ...over };
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: FIXTURE_NOW });
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  draws.page = 0;
  const aside = { updates: 0 };
  const client = createTestQueryClient();
  // No bought name: its read is answered, so it draws nothing later.
  client.setQueryData(["coin-name", detail.presale.presale_id], { sale: null, offer: null, name: null });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, inApp(<>
    <SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />
    <Profiler id="aside" onRender={(_id, phase) => { if (phase !== "mount") aside.updates += 1; }}>
      <SaleAside detail={detail} kit={null} nowMs={FIXTURE_NOW} />
    </Profiler>
  </>))));
  const pass = (ms: number) => act(async () => { t.mock.timers.tick(ms); });
  const text = (selector: string) => container.querySelector(selector)?.textContent ?? "";
  /** The first screen's two answers: may I buy, and until when. */
  const says = () => [text(".answer h2"), text(".answer p")];
  return { aside, pass, says, text };
}

test("on a quiet open sale, a second redraws the countdown and not the page", async (t) => {
  const page = await mountSale(t, openSale(5 * 60 * SECOND + 30 * SECOND));
  const mounted = draws.page;
  // Its closed Details names its panel once, while the page is put together.
  const placed = page.aside.updates;
  assert.equal(page.says()[1], "5m 30s left");
  const shown: string[] = [];
  for (let second = 1; second <= 10; second++) {
    await page.pass(SECOND);
    shown.push(page.says()[1]!);
  }
  assert.deepEqual(shown, [29, 28, 27, 26, 25, 24, 23, 22, 21, 20].map((second) => `5m ${second}s left`));
  t.diagnostic(`SaleView renders in 10 s: ${draws.page - mounted}; SaleAside commits: ${page.aside.updates - placed}`);
  assert.equal(draws.page - mounted, 0, "the page body does not redraw while only the countdown moves");
  assert.equal(page.aside.updates - placed, 0, "the right column does not redraw either");
});

test("the page and its side box close within a second of the sale's end", async (t) => {
  const page = await mountSale(t, openSale(3 * SECOND));
  const box = () => page.text(".side-box h2");
  assert.deepEqual([page.says(), box()], [["Anyone can buy", "0m 3s left"], "Buy MRDN"]);
  await page.pass(3 * SECOND - 1);
  assert.equal(page.says()[0], "Anyone can buy", "still open a moment before the end");
  await page.pass(1);
  assert.deepEqual([page.says(), box()], [["Sale ended", "Checking the final total"], "Did you buy?"], "its read is from before the end, so a last buy may be missing");
  assert.doesNotMatch(page.text("[data-sale-page]"), / left/);
});

test("a list sale opens to everyone on the page by itself, in one redraw, at the moment its second phase comes", async (t) => {
  const { presale, terms } = openSale(HOUR);
  const list = { allowlisted: true, min_commitment_usd: null, min_commitment_atoms: null, wallet_cap_usd: null, wallet_cap_atoms: null };
  const page = await mountSale(t, { presale: { ...presale, ...list }, terms: { ...terms!, eligibility: { kind: "allowlisted", wallets: 10_001 },
    public_buy: { from_ms: FIXTURE_NOW + 3 * SECOND, min_atoms: "10000000", hard_cap_from_ms: null } } });
  await page.pass(3 * SECOND - 1);
  assert.deepEqual(page.says(), ["Allowlist first", "Opens to everyone in 0m 0s"]);
  const before = draws.page;
  await page.pass(1);
  assert.deepEqual(page.says(), ["Anyone can buy", "59m 57s left"]);
  assert.equal(draws.page - before, 1);
  await page.pass(HOUR);
  assert.equal(page.says()[0], "Sale ended", "the page still closes after its second phase");
});

test("an upcoming sale keeps waiting for the server after its start time passes", async (t) => {
  const detail = fixtureDetail("mrdn");
  const pending: SocialPresaleDetail = { ...detail, presale: { ...detail.presale, phase: "pending", start_ms: FIXTURE_NOW + 2 * SECOND, opened_ms: null } };
  const page = await mountSale(t, pending);
  assert.deepEqual(page.says(), ["Opens soon", "For everyone"]);
  await page.pass(10 * SECOND);
  assert.deepEqual(page.says(), ["Opens soon", "For everyone"]);
});
