import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { setPageReader } = await import("#web/components/social/page-reader.ts");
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
  const render = (next: React.ReactNode, account: string | null = "one") => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="me" getAccessToken={async () => account}>
      <SocialAccountContext value={(account ? { status: "ready", account: { account_id: account, callsign: account, wallets: [] } } : { status: "loading", account: null }) as never}>{next}</SocialAccountContext>
    </SocialViewerProvider>)));
  await render(node);
  return { page, client, render, settle: () => act(async () => settleQueries(client)) };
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
    if (!url.pathname.includes("/me/following/pads/")) return Response.json({ trades: [trade], next_before: null });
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

// Fails if two accounts of one session, as two wallets are, share what "Following" found, or if the list stays once the
// server refuses the session. Both follow as many people.
test("one account's followed people's trades are never another's, and go with a refused session", async t => {
  const other = { ...trade, cursor: "4-1-0" }, asked: string[] = [];
  let refused = false;
  const search = { ...EVERY_TRADE, sources: [{ following: true as const }] };
  function List() {
    const { rows, error } = useTradePages(launch, search, { enabled: true, head: "3:1:0:0", limit: 100 });
    return <>{rows ? rows.map(row => row.position).join() || "none" : error ? "failed" : "reading"}</>;
  }
  const { page, client, render, settle } = await draw(t, <p />, () => Response.json({}));
  t.mock.method(globalThis, "fetch", async (_: RequestInfo | URL, init?: RequestInit) => {
    const who = new Headers(init?.headers).get("authorization") ?? "";
    asked.push(who);
    return refused ? Response.json({ error: { code: "unauthorized", message: "" } }, { status: 401 }) : Response.json({ trades: [who.endsWith("one") ? trade : other], next_before: null });
  });
  setPageReader(client, "one session");
  t.after(() => setPageReader(client, null));
  await render(<List />);
  await waitFor(() => page.textContent === "3:1:0:0", "the first account's list");
  await render(<List />, null);
  assert.equal(page.textContent, "reading");
  const before = asked.length;
  await settle();
  assert.equal(asked.length, before, "nothing is asked while it is not known who it is");
  await render(<List />, "two");
  assert.notEqual(page.textContent, "3:1:0:0");
  await waitFor(() => page.textContent === "4:1:0:0", "the second account's own");
  refused = true;
  await act(async () => { await client.refetchQueries({ predicate: ({ queryKey }) => queryKey.includes("pad-trades") }); await settleQueries(client); });
  await waitFor(() => page.textContent === "failed", "the list to go");
});

// Fails if an older page that was asked for before the server refused the session joins the list once it takes it again: the
// first time, or the second.
for (const [what, source] of [["the followed people's trades", { following: true as const }], ["the viewer's own", { own: [friend] }]] as const) test(`an older page of ${what} that was on its way when the session was refused does not come back`, async t => {
  const search = { ...EVERY_TRADE, sources: [source] };
  let refused = false, sent = Promise.withResolvers<void>(), late = Promise.withResolvers<Response>();
  function List() {
    const { rows, older } = useTradePages(launch, search, { enabled: true, head: "3:1:0:0", limit: 100 });
    return <>{rows?.map(row => row.position).join()}{older.load && <button type="button" aria-label="Show more" onClick={older.load} />}</>;
  }
  const { page, client, render, settle } = await draw(t, <p />, url => {
    if (url.searchParams.has("before")) { sent.resolve(); return late.promise; }
    return refused ? Response.json({ error: { code: "unauthorized", message: "" } }, { status: 401 }) : Response.json({ trades: [trade], next_before: "3-1-0" });
  });
  setPageReader(client, "one session");
  t.after(() => setPageReader(client, null));
  const older = () => page.querySelector("button"), again = () => act(async () => { await client.refetchQueries({ predicate: ({ queryKey }) => queryKey.includes("pad-trades") }); });
  await render(<List />);
  for (const time of ["first", "second"]) {
    await waitFor(() => page.textContent === "3:1:0:0" && older(), "the list, with more behind it");
    sent = Promise.withResolvers();
    const slow = late = Promise.withResolvers();
    await act(async () => { older()!.click(); await sent.promise; });
    refused = true;
    await again();
    refused = false;
    await again();
    await waitFor(() => page.textContent === "3:1:0:0", "the list to come back");
    await act(async () => { slow.resolve(Response.json({ trades: [{ ...trade, cursor: "2-1-0", timestamp_ms: 2 }], next_before: null })); });
    await settle();
    assert.equal(page.textContent, "3:1:0:0", `the ${time} time`);
  }
});
