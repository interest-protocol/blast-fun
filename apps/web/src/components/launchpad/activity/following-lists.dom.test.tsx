import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { CoinHolders, CoinTraders } = await import("#web/components/social/bonding/CoinPeople.tsx");
const { askAgain } = await import("#web/components/social/bonding/coin-people.ts");
const { setPageReader } = await import("#web/components/social/page-reader.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { TradeFilters } = await import("./TradeFilters.tsx");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { TradeViewContext, useInspection } = await import("./trade-view.ts");

const LAUNCH = "0x" + "a".repeat(64), OTHER = "0x" + "b".repeat(64);
const coinOf = (launchId: string) => ({ coinType: launchId + "::pico::PICO", launchId, symbol: "PICO", decimals: 6 });
const LISTS = {
  trades: () => <TradeFilters active />,
  holders: (launch: string) => <CoinHolders key={launch} coin={coinOf(launch)} />,
  traders: (launch: string) => <CoinTraders key={launch} coin={coinOf(launch)} />,
};
type List = keyof typeof LISTS;

function Follows({ who, children }: Readonly<{ who: readonly string[]; children: React.ReactNode }>) {
  const view = useInspection()!;
  return <TradeViewContext value={{ ...view, audience: { ...view.audience, following: new Set(who) } }}>{children}</TradeViewContext>;
}

const refusal = (status: number, code: string) => Response.json({ error: { code, message: "" } }, { status });
const page = (list: List) => Response.json({ [list]: [], total: 0, next_offset: null, next_before: null });

async function open(t: TestContext, list: List, answer: () => Response, who: readonly string[] = ["maya"], /** What a wallet holds or made, whoever asks. */ about: object | null = null) {
  askAgain();
  const asked: string[] = [], looked: string[] = [], lookedUp = () => looked.push(list);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname.includes("/me/following/pads/")) {
      asked.push(url.pathname.split("/").at(-1) + url.search);
      return answer();
    }
    if (about && (url.pathname.includes("/wallets/") || url.searchParams.has("wallet"))) { lookedUp(); return Response.json({ wallet: about, traders: [], total: 1, next_offset: null }); }
    return url.pathname.endsWith("/" + list) ? page(list) : Response.json({}, { status: 404 });
  });
  const place = dom.document.createElement("div"), client = createTestQueryClient(), root = createRoot(place);
  dom.document.body.append(place);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); place.remove(); });
  const show = async (launch: string | null) => {
    await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="me" getAccessToken={async () => "token"}>
      <SocialAccountContext value={{ status: "ready", account: { account_id: "one", callsign: "me", wallets: [] } } as never}>
        <TradeInspection key={launch} coin={null} launch={launch} dev={null}><Follows who={who}>{LISTS[list](launch ?? LAUNCH)}</Follows></TradeInspection>
      </SocialAccountContext>
    </SocialViewerProvider>)));
    await act(async () => settleQueries(client));
  };
  await show(LAUNCH);
  return {
    asked, looked, place, show, client, offered: () => [...place.querySelectorAll("button")].some(button => button.textContent === "Following"),
    text: () => place.textContent!, press: (name: string) => act(async () => {
      [...place.querySelectorAll("button")].find(button => button.textContent === name)!.click();
      await settleQueries(client);
    }),
  };
}

// Each test is a visit of its own: a list opens again as it was left.
test.beforeEach(() => window.history.replaceState(null, "", "/"));

for (const list of Object.keys(LISTS) as List[]) {
  // Fails if a page that is live before its server offers a choice that can only fail, or if "this coin isn't here" or a
  // server that is down for a moment passes for "no such list".
  test(`${list}: Following is a choice only where the server has the list`, async t => {
    for (const [what, answer, offers] of [
      ["the list", () => page(list), true],
      ["no such route on the API", () => refusal(403, "private_gateway_forbidden"), false],
      ["no such list on blast-infra", () => refusal(404, "not_found"), false],
      ["no such route on the website's own server", () => new Response(null, { status: 404 }), false],
      ["a question an older blast-infra doesn't know", () => refusal(400, "invalid_parameter"), false],
      ["no such coin", () => refusal(404, "coin_not_found"), true],
      ["more people than it looks through", () => refusal(422, "following_too_many"), true],
      ["a server that is down", () => refusal(503, "service_unavailable"), true],
    ] as const) await t.test(what, async t => {
      const { offered, asked } = await open(t, list, answer);
      assert.equal(offered(), offers);
      assert.equal(asked.length, 1);
    });
  });

  test(`${list}: Following appears by itself once the server has the list, and is not asked about again`, async t => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
    let live = false;
    const { offered, asked, show } = await open(t, list, () => live ? page(list) : refusal(403, "private_gateway_forbidden"));
    live = true;
    await show(OTHER);
    assert.equal(asked.length, 1, "one answer stands for every coin");
    t.mock.timers.tick(600_001);
    await show(LAUNCH);
    await waitFor(offered, "the choice");
    t.mock.timers.tick(600_001);
    await show(OTHER);
    assert.equal(offered(), true);
    assert.equal(asked.length, 2);
  });
}

for (const list of ["holders", "traders"] as const) {
  test(`${list}: a real failure says so and can be tried again`, async t => {
    let down = false;
    const { press, text } = await open(t, list, () => down ? refusal(503, "service_unavailable") : page(list));
    down = true;
    await press("Following");
    await waitFor(() => /could not load|unavailable right now/.test(text()), "that it failed");
    down = false;
    await press("Retry");
    await waitFor(() => /Nobody you follow/.test(text()), "the server's own answer");
  });
}

for (const list of ["holders", "traders"] as const) {
  test(`${list}: somebody who follows too many wallets is told so, not to try again`, async t => {
    const { press, text } = await open(t, list, () => refusal(422, "following_too_many"));
    await press("Following");
    await waitFor(() => /You follow too many wallets to list them here/.test(text()), "why there is no list");
    assert.doesNotMatch(text(), /Retry|unavailable|could not load/);
  });
}

const friend = "0x" + "7".repeat(64);
for (const list of ["holders", "traders"] as const) {
  // Fails if looking for a wallet brings back what the server left out of the viewer's list, as they keep it to themselves.
  test(`${list}: a search among those followed finds nobody the server left out`, async t => {
    const { press, text, looked, place, client } = await open(t, list, () => page(list), ["maya", friend],
      { address: friend, rank: 1, balance: "1000000", value_usd: "999", share_bps: "10", profit_usd: "5", profit_bps: "100" });
    await press("Following");
    await act(async () => place.querySelector<HTMLElement>('button[aria-label^="Find a wallet"]')!.click());
    await act(async () => {
      const field = place.querySelector<HTMLInputElement>('input[type="search"]')!;
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, friend);
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await waitFor(() => looked.length > 0, "the wallet to be looked up");
    await act(async () => settleQueries(client));
    assert.equal(place.querySelectorAll("ol li").length, 0);
    assert.match(text(), /Nobody found/);
  });
}

for (const list of ["holders", "traders"] as const) {
  // Fails if a search that goes on by itself starts again at every refusal: the first page answers, the second refuses the
  // session, and that forgets the first.
  test(`${list}: a session refused on a later page does not start the search again and again`, async t => {
    const { press, place, client, asked } = await open(t, list, () => asked.at(-1)!.includes("offset=")
      ? refusal(401, "unauthorized") : Response.json({ [list]: [], total: 200, next_offset: 50 }));
    setPageReader(client, "one session");
    t.after(() => setPageReader(client, null));
    await press("Following");
    await act(async () => place.querySelector<HTMLElement>('button[aria-label^="Find a wallet"]')!.click());
    const before = asked.length;
    await act(async () => {
      const field = place.querySelector<HTMLInputElement>('input[type="search"]')!;
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, "0x7777777");
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await waitFor(() => asked.slice(before).some(path => path.includes("offset=")), "the next page");
    await act(async () => settleQueries(client));
    const rest = asked.length;
    await act(async () => { await new Promise(done => { setTimeout(done, 100); }); });
    assert.equal(asked.length, rest, "nothing more is asked by itself");
    await press("Look further");
    assert.ok(asked.length > rest, "a press goes on");
  });
}

test("nobody is asked for a viewer who follows nobody, or on a coin no server keeps", async t => {
  assert.equal((await open(t, "trades", () => page("trades"), [])).asked.length, 0);
  const { asked, offered, show } = await open(t, "trades", () => page("trades"));
  await show(null);
  assert.equal(offered(), false);
  assert.equal(asked.length, 1);
});
