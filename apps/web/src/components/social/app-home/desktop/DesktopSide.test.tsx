import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { HomeActivityStreamPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { installTestDom, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";

const { document } = installTestDom();
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { environmentManager } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopSide } = await import("./DesktopSide.tsx");
const { ANSWER_TTL_MS, forgetTapeNames, setTapeNamesEnabled } = await import("../../buy-alerts/tape-names.ts");

// It took this process for a server, where a query sets no timer.
environmentManager.setIsServer(() => false);

const NOW = 1_800_000_000_000;
const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
const MOONCAT = { type: "account", callsign: "mooncat", avatar_url: null, display_name: null, x_handle: null, verified: false, path: "/@mooncat" };
const WALLET = { type: "address", address: `0x${"7".repeat(64)}`, short: "0x7777…7777" };
const pageOf = (actor: object): HomeActivityStreamPage => ({
  events: [{
    activity_id: "95:1:0:0", entry_id: "a:95:1:0:0", kind: "trade_buy", occurred_at_ms: NOW - 60_000, digest: null,
    quote: { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "10000000000", usd: "42.00", usd_complete: true },
    tokens: "1000000000000", refund: null, has_why: false, actor, market_cap_usd: null,
    coin: { coin_type: `0x${"a".repeat(64)}::moon::MOON`, presale_id: null, symbol: "MOON", name: "Moon", icon_url: null, chain: "sui", network: "mainnet", lifecycle: "live", decimals: 9 },
  }],
  window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, clock_ms: NOW, next_cursor: null, as_of: { checkpoint: 100, timestamp_ms: NOW, lag_ms: 0 },
}) as unknown as HomeActivityStreamPage;

async function side(t: TestContext, answer: () => Response) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () => { reads += 1; return answer(); });
  const queries = createTestQueryClient({ queries: { gcTime: 600_000 } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  setTapeNamesEnabled(true);
  t.after(async () => {
    await act(async () => { root.unmount(); forgetTapeNames(); });
    container.remove();
    queries.clear();
  });
  /** An answer passes through a few turns, and the query tells its readers on a timer. */
  const settle = async () => {
    for (let turn = 0; turn < 4; turn += 1) await act(async () => { await new Promise((resolve) => setImmediate(resolve)); t.mock.timers.tick(0); });
  };
  await act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <DesktopSide board={null} guest latest={null} nowMs={NOW} on onHide={() => undefined} portfolio={{} as Portfolio} signIn={() => undefined} />
  </AppRouterContext>)));
  await settle();
  assert.match(container.textContent, /MOON/);
  return {
    row: () => container.querySelector("li")!.textContent,
    reads: () => reads,
    pass: async (ms: number) => { await act(async () => t.mock.timers.tick(ms)); await settle(); },
    hold: () => act(async () => { container.querySelector("ul")!.parentElement!.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })); }),
  };
}

test("a trader who went private leaves Live before their name lapses, also from a row the reader holds", async (t) => {
  let actor: object = MOONCAT;
  const { row, reads, pass, hold } = await side(t, () => Response.json(pageOf(actor)));
  assert.match(row(), /mooncat/);
  await pass(ANSWER_TTL_MS - 5_000);
  assert.match(row(), /mooncat/, "read again, and still true");
  assert.equal(reads(), 2);
  await pass(20_000);
  assert.match(row(), /mooncat/, "past the first answer's time");
  await hold();
  actor = WALLET;
  await pass(ANSWER_TTL_MS - 25_000 + 1_000);
  await pass(ANSWER_TTL_MS);
  assert.doesNotMatch(row(), /mooncat/);
  assert.match(row(), /0x77…7777/);
});

test("a name lapses when the list can't be read again, and names switched off and on don't bring it back", async (t) => {
  let busy = false;
  const { row, pass } = await side(t, () => busy ? Response.json({ error: "busy" }, { status: 503 }) : Response.json(pageOf(MOONCAT)));
  busy = true;
  await pass(ANSWER_TTL_MS - 1);
  assert.match(row(), /mooncat/);
  await pass(1);
  assert.doesNotMatch(row(), /mooncat/);
  await act(async () => { setTapeNamesEnabled(false); });
  await act(async () => { setTapeNamesEnabled(true); });
  assert.doesNotMatch(row(), /mooncat/);
  assert.match(row(), /MOON/, "the trade itself stays");
});
