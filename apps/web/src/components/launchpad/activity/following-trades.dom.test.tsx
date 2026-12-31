import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { askTradesAgain, EVERY_TRADE } = await import("./pad-trades.ts");
const { useTradePages } = await import("./use-pad-trades.ts");
const { CLEAR } = await import("./inspection.ts");
const { FoundTrades, useSearchesTrades } = await import("./FoundTrades.tsx");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { TradeViewContext, useFillFilter, useInspection } = await import("./trade-view.ts");

const launch = "0x" + "a".repeat(64), friend = "0x" + "1".repeat(64);
const trade = { cursor: "3-1-0", timestamp_ms: 3, digest: "d", venue: "curve", trader: friend, side: "buy", quote_amount: "1", coin_amount: "1", amount_usd: "5.00", action: "first_buy", history_known: true };

async function draw(t: TestContext, node: React.ReactNode, answer: (url: URL) => Response | Promise<Response>) {
  askTradesAgain();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => answer(new URL(String(input), "https://blast.test")));
  const page = dom.document.createElement("div"), client = createTestQueryClient(), root = createRoot(page);
  dom.document.body.append(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); askTradesAgain(); });
  const render = (next: React.ReactNode) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="me" getAccessToken={async () => "token"}>{next}</SocialViewerProvider>)));
  await render(node);
  return { page, render, settle: () => act(async () => settleQueries(client)) };
}

/** The coin's Trades tab with Following on. `known`: the coin is one whose trades a server keeps. */
function Following({ known = true, children }: Readonly<{ known?: boolean; children: React.ReactNode }>) {
  return <TradeInspection coin={null} launch={known ? launch : null} dev={null}><FollowingOn>{children}</FollowingOn></TradeInspection>;
}
function FollowingOn({ children }: Readonly<{ children: React.ReactNode }>) {
  const view = useInspection()!;
  return <TradeViewContext value={{ ...view, filters: { ...CLEAR, cohort: "following" }, audience: { ...view.audience, following: new Set([friend, "maya"]) } }}>{children}</TradeViewContext>;
}

// Fails if the page guesses which public trades are by somebody the viewer follows. A name it learned earlier is no
// proof: the wallet may have been unlinked, and linked again, since.
test("without the server's answer Following lists nobody's trades, and asks again when told to", async t => {
  let up = false, asked = 0;
  const units = { symbol: "PICO", decimals: 0, quote: { symbol: "SUI", decimals: 9 } };
  function Table() {
    return useSearchesTrades() ? <FoundTrades headOf={() => "3:1:0:0"} units={units} explorer={null} sample={[]} /> : <p>The page’s own trades</p>;
  }
  const { page, settle } = await draw(t, <Following><Table /></Following>, url => {
    if (url.pathname === TRADER_PROFILES_PATH) return Response.json({ [`${friend}:1`]: { callsign: "maya", avatarUrl: null } });
    if (!url.pathname.includes("/me/following/")) return Response.json({ trades: [trade], next_before: null });
    // Not the question whether the server has the list.
    if (url.searchParams.get("limit") !== "1") asked++;
    return up ? Response.json({ trades: [trade], next_before: null }) : Response.json({ error: { code: "coin_not_found", message: "" } }, { status: 404 });
  });
  await settle();
  await waitFor(() => /Trades couldn’t load/.test(page.textContent!), "the list says that it has no answer");
  assert.equal(page.querySelectorAll("ol li").length, 0);
  assert.equal(asked, 1);
  up = true;
  await act(async () => { [...page.querySelectorAll("button")].find(button => button.textContent === "Try again")!.click(); });
  await waitFor(() => page.querySelectorAll("ol li").length === 1, "the server's own answer");
});

test("somebody who follows too many wallets is told so, not to try again", async t => {
  const units = { symbol: "PICO", decimals: 0, quote: { symbol: "SUI", decimals: 9 } };
  const { page, settle } = await draw(t, <Following><FoundTrades headOf={() => "3:1:0:0"} units={units} explorer={null} sample={[]} /></Following>, url =>
    url.pathname.includes("/me/following/") ? Response.json({ error: { code: "following_too_many", message: "" } }, { status: 422 }) : Response.json({ trades: [trade], next_before: null }));
  await settle();
  await waitFor(() => /You follow too many wallets to list them here/.test(page.textContent!), "why there is no list");
  assert.deepEqual([...page.querySelectorAll("button")].map(button => button.textContent), ["Clear filters"]);
});

test("a trade is by somebody followed only where it came with their name", async t => {
  const row = { id: "a", timestampMs: 1, side: "buy", usd: "5", atoms: "1", decimals: 0 } as const;
  function Kept() {
    const filter = useFillFilter((one: Readonly<{ address: string | null; callsign?: string }>) => ({ ...row, ...one }))!;
    return <>{[{ address: friend }, { address: null, callsign: "maya" }, { address: null, callsign: "leo" }].map(one => filter.matches(one) ? "shown " : "left out ")}</>;
  }
  const { page } = await draw(t, <Following><Kept /></Following>, () => Response.json({}, { status: 404 }));
  assert.equal(page.textContent, "left out shown left out ");
});

// Fails if the public trades at hand stand in for the server's own answer about the people followed.
test("the coin's public trades never stand in while the followed people's are on their way", async t => {
  let land: (answer: Response) => void = () => {};
  const late = new Promise<Response>(resolve => { land = resolve; });
  function List({ following }: Readonly<{ following: boolean }>) {
    const { rows } = useTradePages(launch, following ? { ...EVERY_TRADE, sources: [{ following: true }] } : EVERY_TRADE, { enabled: true, head: "3:1:0:0", limit: 100 });
    return <>{rows ? rows.map(row => row.position).join() || "none" : "reading"}</>;
  }
  const { page, render, settle } = await draw(t, <List following={false} />, url => url.pathname.includes("/me/following/") ? late : Response.json({ trades: [trade], next_before: null }));
  await settle();
  assert.equal(page.textContent, "3:1:0:0");
  await render(<List following />);
  assert.equal(page.textContent, "reading");
  land(Response.json({ trades: [], next_before: null }));
  await waitFor(() => page.textContent === "none", "the server's own answer");
});
