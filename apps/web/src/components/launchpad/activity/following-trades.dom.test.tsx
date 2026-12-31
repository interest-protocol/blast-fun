import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH, traderProfileKey, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useFollowedAt } = await import("#web/components/charts/kline/followed-traders.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { askTradesAgain, EVERY_TRADE } = await import("./pad-trades.ts");
const { useTradePages } = await import("./use-pad-trades.ts");

const launch = "0x" + "a".repeat(64), friend = "0x" + "1".repeat(64);
/** When the friend began to share this wallet's trades. */
const SHARED_MS = 1_000;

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

// Fails if a trade from before somebody shared their wallet shows as theirs, because the wallet is one the viewer follows.
test("a followed person's trades from before they shared their wallet are never among theirs", async t => {
  const trades = [{ address: friend, timestampMs: SHARED_MS + 1 }, { address: friend, timestampMs: SHARED_MS - 1 }], followed = new Set([friend]);
  function Mine() {
    const { isFollowed } = useFollowedAt(trades, followed, true);
    return <>{trades.map(({ address, timestampMs }) => isFollowed(address, timestampMs) ? "shown " : "left out ")}</>;
  }
  const { page } = await draw(t, <Mine />, url => {
    if (url.pathname !== TRADER_PROFILES_PATH) return Response.json({}, { status: 404 });
    const asked = JSON.parse(url.searchParams.get("traders")!) as TraderProfileRequest[];
    return Response.json(Object.fromEntries(asked.map(one => [traderProfileKey(one), one.timestampMs >= SHARED_MS ? { callsign: "maya", avatarUrl: null } : null])));
  });
  await waitFor(() => page.textContent === "shown left out ", "the trade after they shared alone");
});

// Fails if the public trades at hand stand in for the server's own answer about the people followed.
test("the coin's public trades never stand in while the followed people's are on their way", async t => {
  const trade = { cursor: "3-1-0", timestamp_ms: 3, digest: "d", venue: "curve", trader: friend, side: "buy", quote_amount: "1", coin_amount: "1", amount_usd: "5.00", action: "first_buy", history_known: true };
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
