import assert from "node:assert/strict";
import type { QueryClient } from "@tanstack/react-query";
import test, { type TestContext } from "node:test";

import { FIXTURE_ALPHA_THESES, FIXTURE_LAUNCH_ALPHA } from "../../../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";
import { HOLDERS, LISTED_COIN, PRIVATE_STAMP, THESES, thesisCard, thesisEligibility, thesisFeed, thesisHoldings } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
// Without one, every row is on screen.
Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: undefined, writable: true });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { makeQueryClient } = await import("#web/lib/query/client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { usePoolActivity } = await import("#web/components/social/bonding/PoolActivity.tsx");
const { useActivityCounts } = await import("#web/components/social/bonding/activity-counts.ts");
const { LaunchTheses } = await import("#web/components/launchpad/theses/LaunchTheses.tsx");
const { ThesisPages } = await import("./ThesisPages.tsx");

type Reply = Readonly<{ status?: number; body: unknown }>;
/** Read on every request, so a test can change an answer, or work one out as late as it likes. */
type Routes = { theses?: Reply | ((url: URL) => Reply); holdings?: Reply | ((url: URL) => Reply | Promise<Reply>); following?: Reply; eligibility?: Reply; turn?: Reply; holders?: Reply; launch?: Reply; post?: Reply };

const HOUR = 3_600_000;
/** Without a body: an answer cut short, or a proxy's own. */
const answerOf = ({ body, status = 200 }: Reply) => body === undefined ? new Response(null, { status }) : Response.json(body, { status });
const refused = (code: string, status = 409): Reply => ({ status, body: { error: { code, message: "no" } } });
/** What an author has and made, and the list as the server sends it: one answer for everybody, positions and all. */
const BAG = { balance_atoms: "144000000000000000", profit_usd: "812.50", profit_bps: 7_800 };
const LISTED: Reply = { body: { ...thesisFeed(), theses: THESES } };
const Theses = ({ coinType }: Readonly<{ coinType: string }>) => usePoolActivity(coinType, "MANIFEST", {} as never, null).posts;

function routeOf({ pathname, searchParams }: URL, method = "GET"): keyof Routes | undefined {
  switch (pathname) {
    case "/api/social/home/theses": return "theses";
    case "/api/social/home/theses/holdings": return "holdings";
    case "/api/social/home/holders": return "holders";
    case "/api/launchpad/theses": return "launch";
    case "/api/social/me/home/theses": return method === "POST" ? "post" : "following";
    case "/api/social/me/home/theses/eligibility": return searchParams.has("coin") ? "eligibility" : "turn";
    default: return undefined;
  }
}

/** The number on the Theses tab. */
function Counted({ coinType }: Readonly<{ coinType: string }>) {
  return <output>{useActivityCounts(coinType, { coin: coinType }).posts}</output>;
}

/** The Theses tab over the app's own query client and these answers; a holder who may post unless a test says otherwise. */
async function tab(t: TestContext, given: Routes = {}, { signedIn = false, launch = false, counted = false, coinType = LISTED_COIN } = {}) {
  const routes: Routes = { theses: { body: thesisFeed() }, following: { body: thesisFeed([]) }, holders: { body: { ...HOLDERS, holders: [] } }, eligibility: { body: thesisEligibility("holds") }, holdings: { body: thesisHoldings() }, turn: { body: { next_at_ms: null } }, ...given };
  const requests: string[] = [];
  const bodies: unknown[] = [];
  const reads: URL[] = [];
  const bearers: [route: string | undefined, bearer: string | null][] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
    const route = routeOf(url, init?.method);
    reads.push(url);
    bearers.push([route, new Headers(init?.headers).get("authorization")]);
    requests.push(route ?? url.pathname);
    if (route === "post") bodies.push(JSON.parse(String(init?.body)));
    const given = (route && routes[route]) ?? refused("not_found", 404);
    const reply = typeof given === "function" ? await given(url) : given;
    return answerOf(reply);
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  // The app's retry policy, without its backoff.
  const client = makeQueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const render = (signingOut = false, as = "did:test", signed = signedIn) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn={signed} sessionIdentity={as || undefined} callsign={signed ? "jose" : null} signingOut={signingOut} getAccessToken={async () => signed ? "token" : null}>
      {launch ? <LaunchTheses launchId={FIXTURE_LAUNCH_ALPHA} coinType={LISTED_COIN} symbol="MANIFEST" dev={null} /> : <Theses coinType={coinType} />}
      {counted && <Counted coinType={coinType} />}
    </SocialViewerProvider>)));
  await render();
  /** What was asked of the public list ("feed=top"), or whose coin of the viewer's own. */
  const asked = (route: "theses" | "following") => reads.filter((url) => routeOf(url) === route)
    .map(({ searchParams }) => route === "theses" ? `feed=${searchParams.get("feed")}` : searchParams.get("coin"));
  return { container, client, routes, reads, bodies, bearers, asked, signOut: () => render(true), signedOut: () => render(false, "", false), switchTo: (as: string) => render(false, as), count: (route: string) => requests.filter((entry) => entry === route).length };
}

/** A refresh asks about the theses on screen, which the list hears of a moment after they stand still. */
async function refreshUntil(client: QueryClient, shows: () => boolean) {
  for (let refresh = 0; !shows(); refresh += 1) {
    assert.ok(refresh < 1_000, "a refresh changes nothing");
    await act(() => client.refetchQueries());
  }
}

const text = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const button = (container: HTMLElement, name: string) => [...container.querySelectorAll("button")].find((entry) => text(entry) === name);
const rowsOf = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[aria-label="Theses"] > li')];
const box = (container: HTMLElement) => waitFor(() => container.querySelector("textarea"), "the box");
/** What the field is described by: what people will see, then what stopped the words or the post. */
const said = (container: HTMLElement) => container.querySelector("textarea")!.getAttribute("aria-describedby")!.split(" ").map((id) => text(document.getElementById(id)));

async function type(container: HTMLElement, words: string) {
  const field = await box(container);
  await act(async () => { setInputValue(field, words); field.dispatchEvent(testEvent("input")); });
  return field;
}

async function write(container: HTMLElement, words: string) {
  await type(container, words);
  await act(async () => button(container, "Post")!.click());
}

test("a visitor reads every thesis with its result and what became of the position, and is asked to sign in to post", async (t) => {
  const { container, count } = await tab(t);
  await waitFor(() => /Still holds/.test(text(rowsOf(container)[0])), "the theses");
  const [win, long, loss, reserved] = rowsOf(container).map(text);
  assert.match(win!, /mika_trades, \d+d at \$84K.*Fees keep climbing.*\$MANIFEST since 3\.4×Still holds/);
  assert.match(long!, /Added 38%/);
  assert.match(loss!, /\$MANIFEST since −49\.8%Sold at \+20\.0%, 2h later/);
  assert.doesNotMatch(reserved!, /hold|sold|added|moved|Closed/i, "a private position says nothing");
  assert.ok([...container.querySelectorAll("a")].some((link) => text(link) === "Sign in to post"));
  assert.equal(count("eligibility") + count("turn"), 0);
});

test("a holder posts, the thesis takes the top row, and the box closes until the next turn", async (t) => {
  const thesis = { ...thesisCard(99, "jose", { hoursAgo: 0, text: "Adding here." }), position: { state: "holds" as const } };
  const { container, bodies, count } = await tab(t, { post: { status: 201, body: { thesis, next_at_ms: Date.now() + 6 * HOUR } } }, { signedIn: true });
  await box(container);
  assert.equal(said(container)[0], "Shows if you add or sell");
  assert.equal(button(container, "Post")!.disabled, true);
  const field = await type(container, "Adding here.");
  await act(async () => { field.dispatchEvent(testEvent("keydown", { key: "Enter", repeat: true })); });
  assert.equal(bodies.length, 0, "a held Enter is no press");
  await act(async () => { field.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  await waitFor(() => /Adding here/.test(text(rowsOf(container)[0])), "the new row");
  assert.match(text(rowsOf(container)[0]), /Still holds/, "as the post was answered, before the private read knows it");
  assert.deepEqual(bodies, [{ coin_type: LISTED_COIN, text: "Adding here.", card: true }]);
  assert.equal(rowsOf(container).length, THESES.length + 1);
  assert.equal(container.querySelector("textarea"), null);
  assert.match(text(container.querySelector("p[role=status]")), /^Your next thesis opens at \d/);
  assert.equal(count("turn"), 1);
});

// Fails if the post's own answer stays behind the private read's: a sale would be taken back by an answer that has no word on it.
test("a new thesis whose position was sold never holds again when a later answer leaves it out", async (t) => {
  const thesis = { ...thesisCard(99, "jose", { hoursAgo: 0, text: "Adding here." }), position: { state: "holds" as const } };
  const { container, routes, client } = await tab(t, { post: { status: 201, body: { thesis, next_at_ms: Date.now() + 6 * HOUR } } }, { signedIn: true });
  await write(container, "Adding here.");
  await waitFor(() => /Adding here.*Still holds/.test(text(rowsOf(container)[0])), "as the post was answered");
  await act(() => client.refetchQueries());
  assert.match(text(rowsOf(container)[0]), /Still holds/, "an answer that does not know it yet takes nothing away");
  routes.holdings = { body: thesisHoldings([{ ...thesis, position: { state: "sold", sold_at_ms: Date.now(), sold_price_usd: "0.0003" } }]) };
  await refreshUntil(client, () => /Sold/.test(text(rowsOf(container)[0])));
  routes.holdings = { body: thesisHoldings([]) };
  await act(() => client.refetchQueries());
  await waitFor(() => !/Sold/.test(text(rowsOf(container)[0])), "no word on it");
  assert.match(text(rowsOf(container)[0]), /Adding here/);
  assert.doesNotMatch(text(rowsOf(container)[0]), POSITION);
});

for (const [code, copy] of [["thesis_limit", "One thesis every 6 hours."], ["coin_busy", "Busy now. Try again soon."]] as const) {
  test(`a post refused for ${code} keeps the draft and says why`, async (t) => {
    const { container } = await tab(t, { post: refused(code, 429) }, { signedIn: true });
    await write(container, "Adding here.");
    await waitFor(() => text(container.querySelector("form")).includes(copy), "the reason");
    assert.equal(container.querySelector("textarea")!.value, "Adding here.");
  });
}

test("a refusal newer than the box swaps it for what stops them, and the draft comes back with it", async (t) => {
  const { container, client, routes } = await tab(t, { post: refused("position_syncing") }, { signedIn: true });
  await box(container);
  routes.eligibility = { body: thesisEligibility("syncing") };
  await write(container, "Adding here.");
  await waitFor(() => /still syncing/.test(text(container.querySelector("p[role=status]"))), "what stops them");
  routes.eligibility = { body: thesisEligibility("holds") };
  await act(async () => client.refetchQueries({ queryKey: queryKeys.me.thesisEligibility("did:test", LISTED_COIN) }));
  assert.equal((await box(container)).value, "Adding here.");
});

test("words that can't be posted say why on Post, and are never sent", async (t) => {
  const { container, count } = await tab(t, {}, { signedIn: true });
  for (const [words, stopped] of [["Read https://example.com", "No links"], ["Volume comes back on every dip. ".repeat(9), "Too long"], ["One line.\nAnd another.", "One line"]] as const) {
    const field = await type(container, words);
    assert.equal(button(container, stopped)!.disabled, true);
    await act(async () => { field.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  }
  assert.equal(count("post"), 0);
});

test("a private position's box promises no more than its thesis shows", async (t) => {
  const { container } = await tab(t, { eligibility: { body: thesisEligibility("holds", PRIVATE_STAMP) } }, { signedIn: true });
  await box(container);
  assert.equal(said(container)[0], "Shows you hold or traded");
});

for (const [name, reply, copy, tag] of [
  ["an account still being set up", refused("account_required"), "Pick a callsign to post", "A"],
  ["no linked wallet", { body: thesisEligibility("no_wallet") }, "Link a wallet to post", "A"],
  ["no known trade", { body: thesisEligibility("not_found_trade") }, "We couldn’t find a trade of $MANIFEST from your wallets", "P"],
] as const) {
  test(`${name} gets what stops them in place of the box`, async (t) => {
    const { container } = await tab(t, { eligibility: reply }, { signedIn: true });
    const shown = await waitFor(() => [...container.querySelectorAll("a, p[role=status]")].find((entry) => text(entry) === copy), "the refusal");
    assert.equal(shown.tagName, tag);
    assert.equal(container.querySelector("textarea"), null);
  });
}

test("an outage and a sign-out keep the box's place, so the theses under it stay put", async (t) => {
  const { container, client, routes, signOut } = await tab(t, { eligibility: { status: 503, body: null } }, { signedIn: true });
  const queryKey = queryKeys.me.thesisEligibility("did:test", LISTED_COIN);
  await waitFor(() => client.getQueryState(queryKey)?.status === "error", "the failed read");
  const emptyBox = () => [...container.children].some((part) => part.className === "box" && part.childElementCount === 0);
  await waitFor(emptyBox, "the empty box");
  routes.eligibility = { body: thesisEligibility("holds") };
  await act(async () => client.refetchQueries({ queryKey }));
  await box(container);
  await signOut();
  assert.ok(emptyBox());
});

test("no theses at all is one sentence under the box", async (t) => {
  const { container } = await tab(t, { theses: { body: thesisFeed([]) } });
  await waitFor(() => /No theses yet/.test(text(container)), "the empty list");
  assert.equal(text(container), "Why $MANIFEST?Sign in to postNo theses yet");
});

test("Top, Newest and Following are each one press, and Still holding leaves out who sold or keeps it private", async (t) => {
  const { container, asked } = await tab(t, {}, { signedIn: true });
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
  assert.deepEqual(asked("theses"), ["feed=top"], "it opens on Top");
  const press = (name: string) => act(async () => [...container.querySelectorAll<HTMLElement>('[role=group][aria-label="Filter theses"] :is([role=radio], button)')].find((entry) => text(entry) === name)!.click());
  await press("Still holding");
  await waitFor(() => rowsOf(container).length === 2, "the two who hold");
  assert.ok(rowsOf(container).every((row) => /mika|aleksandra/.test(text(row))));
  await press("Still holding");
  await press("Newest");
  await waitFor(() => asked("theses").includes("feed=new") && rowsOf(container).length === THESES.length, "the newest");
  await press("Following");
  await waitFor(() => /No theses on \$MANIFEST from people you follow/.test(text(container)), "nobody followed wrote one");
  assert.deepEqual(asked("following"), [LISTED_COIN], "only this coin's");
  assert.ok(container.querySelector("textarea"), "the box stays");
});

test("Still holding waits for who holds, and says nobody does only once that is known", async (t) => {
  const { container, client, routes } = await tab(t, { holdings: { status: 503, body: null } });
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
  await act(async () => button(container, "Still holding")!.click());
  await waitFor(() => /Theses did not load/.test(text(container.querySelector("[role=alert]"))), "it can't be told");
  routes.holdings = { body: thesisHoldings([THESES[2]!]) };
  await act(async () => button(container, "Retry")!.click());
  await waitFor(() => /No shared holdings found/.test(text(container)), "the only one known has sold");
  routes.holdings = { body: thesisHoldings() };
  await act(() => client.refetchQueries());
  await waitFor(() => rowsOf(container).length === 2, "the two who hold");
});

test("what an author did, has and made is its own request, for the theses on screen", async (t) => {
  const [mika, , dizzy] = THESES;
  const { container, reads, routes, count, client } = await tab(t, { holdings: { body: thesisHoldings(THESES, {
    [mika!.thesis_id]: { balance_atoms: "144000000000000000", profit_usd: "812.50", profit_bps: 7_800 },
    [dizzy!.thesis_id]: { balance_atoms: "0", profit_usd: "-31.40", profit_bps: -1_240 },
  }) } });
  await waitFor(() => /Their position now: \$[\d.]+[KM]?\+78%/.test(text(rowsOf(container)[0])), "the first one's bag");
  assert.match(text(rowsOf(container)[2]), /Their position now: Closed−12%/);
  assert.equal(rowsOf(container).filter((row) => /Their position now/.test(text(row))).length, 2, "one who shares nothing has none");
  const [asked] = reads.filter((url) => url.pathname.endsWith("/holdings"));
  assert.deepEqual(asked!.searchParams.get("theses")!.split(",").toSorted(), THESES.map(({ thesis_id }) => thesis_id).toSorted());
  assert.equal(asked!.searchParams.get("only"), null);
  // The next answer no longer has one of them: they went private, or blocked the viewer.
  routes.holdings = { body: thesisHoldings([]) };
  await act(() => client.refetchQueries());
  await waitFor(() => !/Their position now|Still holds|Added|Sold/.test(rowsOf(container).map(text).join()), "nobody has one");
  assert.equal(count("holdings"), 2);
});

const NO_ROUTE = refused("read_forbidden", 403);

test("a server without that request says what became of a position in its list, for six minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const { container, routes, count } = await tab(t, { holdings: NO_ROUTE, theses: LISTED });
  await waitFor(() => /Still holds/.test(text(rowsOf(container)[0])), "the list's word");
  assert.equal(count("holdings"), 1);
  routes.theses = refused("internal", 500);
  await act(async () => { t.mock.timers.tick(361_000); });
  assert.doesNotMatch(rowsOf(container).map(text).join(), /Still holds|Added|Sold/);
  assert.equal(rowsOf(container).length, THESES.length, "the words stay");
});

test("a server without that request can say that everybody sold", async (t) => {
  const sold = THESES.map((card) => ({ ...card, position: { state: "sold" as const, sold_at_ms: Date.now() - HOUR, sold_price_usd: "0.0003" } }));
  const { container } = await tab(t, { holdings: NO_ROUTE, theses: { body: { ...thesisFeed(), theses: sold } } });
  await waitFor(() => /Sold/.test(text(rowsOf(container)[0])), "the theses");
  await act(async () => button(container, "Still holding")!.click());
  await waitFor(() => /No shared holdings found/.test(text(container)), "the answer");
  assert.equal(button(container, "Retry"), undefined, "nothing failed");
});

// Fails if the list everybody shares says a position this viewer's own answer has not.
for (const [name, holdings] of [
  ["is on its way", () => new Promise<Reply>(() => undefined)],
  ["failed", refused("internal", 500)],
  ["refuses the person", refused("account_required", 403)],
  ["refuses their session", refused("unauthorized", 401)],
  ["has no positions", { body: { holdings: { [THESES[0]!.thesis_id]: BAG } } }],
] as const) {
  test(`the list's word on a position does not stand while the viewer's own answer ${name}`, async (t) => {
    const { container, count, client } = await tab(t, { theses: LISTED, holdings }, { signedIn: true });
    await waitFor(() => rowsOf(container).length === THESES.length && count("holdings") > 0, "the theses");
    await waitFor(() => client.isFetching() === (typeof holdings === "function" ? 1 : 0), "every answer but one on its way");
    assert.doesNotMatch(rowsOf(container).map(text).join(), /Still holds|Added|Sold|Their position now/);
  });
}

test("a position in the list goes when the viewer's own answer leaves it out: its author went private or blocked them", async (t) => {
  const { container } = await tab(t, { theses: LISTED, holdings: { body: thesisHoldings([THESES[0]!]) } });
  await waitFor(() => /Still holds/.test(text(rowsOf(container)[0])), "the one it has");
  assert.doesNotMatch(rowsOf(container).map(text).join(), /Added|Sold/);
  assert.equal(rowsOf(container).length, THESES.length, "the words stay");
});

// Fails if the word and the balance come from two answers: the crumb left by a sale would then be a position again.
test("who sold and kept a thousandth stays sold, and goes with its balance after six minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const [mika] = THESES;
  const sold = { ...mika!, position: { state: "sold" as const, sold_at_ms: Date.now() - HOUR, sold_price_usd: "0.0003" } };
  const { container, routes, client } = await tab(t, { theses: LISTED, holdings: { body: thesisHoldings([sold], { [sold.thesis_id]: { ...BAG, balance_atoms: "144000000000000" } }) } });
  await waitFor(() => /Sold.*Their position now: Closed\+78%|Their position now: Closed\+78%.*Sold/.test(text(rowsOf(container)[0])), "the sale");
  routes.theses = refused("internal", 500);
  routes.holdings = refused("internal", 500);
  await act(async () => { t.mock.timers.tick(361_000); });
  assert.doesNotMatch(text(rowsOf(container)[0]), /Sold|Still holds|Their position now/);
  routes.holdings = { body: thesisHoldings([sold], { [sold.thesis_id]: { ...BAG, balance_atoms: "144000000000000" } }) };
  await act(async () => button(container, "Still holding")!.click());
  await act(() => client.refetchQueries());
  await waitFor(() => /No shared holdings found/.test(text(container)), "a crumb is not held");
});

const POSITION = /Still holds|Added|Sold|Their position now/;
const allRows = (container: HTMLElement) => rowsOf(container).map(text).join();

test("a refused session and a sign-out take positions and profit away at once, and no later failure brings them back", async (t) => {
  const { container, routes, client, bearers, signOut, signedOut } = await tab(t, { holdings: { body: thesisHoldings(THESES, { [THESES[0]!.thesis_id]: BAG }) } }, { signedIn: true });
  const told = () => waitFor(() => /Still holds/.test(allRows(container)) && /Their position now/.test(allRows(container)), "what this viewer was told");
  await told();
  const { holdings } = routes;
  for (const ended of [refused("unauthorized", 401), { status: 401, body: undefined }, { status: 401, body: "signed out" }]) {
    routes.holdings = ended;
    await refreshUntil(client, () => !POSITION.test(allRows(container)));
    routes.holdings = refused("internal", 500);
    await act(() => client.refetchQueries());
    assert.doesNotMatch(allRows(container), POSITION);
    assert.equal(rowsOf(container).length, THESES.length, "the words stay");
    routes.holdings = holdings;
    await act(() => client.refetchQueries());
    await told();
  }
  await signOut();
  assert.doesNotMatch(allRows(container), POSITION, "while the sign-out is under way");
  let answer: (reply: Reply) => void = () => {};
  routes.holdings = () => new Promise<Reply>((done) => { answer = done; });
  await signedOut();
  assert.ok([...container.querySelectorAll("a")].some((link) => text(link) === "Sign in to post"), "a visitor's page");
  assert.doesNotMatch(allRows(container), POSITION, "and once it is done");
  await waitFor(() => bearers.some(([route, bearer]) => route === "holdings" && bearer === null), "asked again as a visitor: the token went with the session");
  await act(async () => answer({ body: thesisHoldings([THESES[1]!]) }));
  await waitFor(() => /Added/.test(text(rowsOf(container)[1])), "what everybody may see");
  assert.doesNotMatch(text(rowsOf(container)[0]), POSITION);
});

// Fails if a refusal met by a longer list forgets only that list's own answer: what the shorter one was told came back with the next.
test("a session refused while a longer list is asked about ends what the shorter one was told", async (t) => {
  const more = (at: number) => THESES.map((card, place) => ({ ...thesisCard(at + place, `later${at + place}`), position: card.position }));
  const pages = (url: URL): Reply => {
    const before = url.searchParams.get("before");
    if (!before) return { body: { ...thesisFeed([], "second"), theses: THESES } };
    return { body: { ...thesisFeed([], before === "second" ? "third" : null), theses: more(before === "second" ? 50 : 70) } };
  };
  const { container, routes, count } = await tab(t, { holdings: { body: thesisHoldings(THESES) }, theses: pages }, { signedIn: true });
  await waitFor(() => /Still holds/.test(allRows(container)), "what this viewer was told");
  routes.holdings = refused("unauthorized", 401);
  const asked = count("holdings");
  await act(async () => (await waitFor(() => button(container, "Show more"), "the button")).click());
  await waitFor(() => rowsOf(container).length === 2 * THESES.length && count("holdings") > asked && !POSITION.test(allRows(container)), "the refusal");
  routes.holdings = () => new Promise<Reply>(() => undefined);
  const again = count("holdings");
  await act(async () => (await waitFor(() => button(container, "Show more"), "the button")).click());
  await waitFor(() => rowsOf(container).length === 3 * THESES.length && count("holdings") > again, "the next question, on its way");
  assert.doesNotMatch(allRows(container), POSITION);
});

test("a server that gets the request while the page is open takes over from its list", async (t) => {
  const { container, routes, client } = await tab(t, { holdings: NO_ROUTE, theses: LISTED });
  await waitFor(() => /Still holds/.test(allRows(container)), "the list's word");
  routes.holdings = { body: thesisHoldings([]) };
  await act(() => client.refetchQueries());
  await waitFor(() => !POSITION.test(allRows(container)), "the viewer's own answer");
});

// Fails if a server older than the request brings back what the viewer was just not told: a private or blocked author.
test("once a server has answered, an older one beside it never brings the list's word back", async (t) => {
  const more = THESES.map((card, at) => ({ ...thesisCard(50 + at, `later${at}`), position: card.position }));
  const pages = (url: URL): Reply => ({ body: url.searchParams.has("before") ? { ...thesisFeed(), theses: more } : { ...thesisFeed([], "next"), theses: THESES } });
  const { container, routes, client, count } = await tab(t, { holdings: { body: thesisHoldings([]) }, theses: pages });
  await waitFor(() => rowsOf(container).length === THESES.length && count("holdings") === 1, "the first page, all of it withheld");
  routes.holdings = NO_ROUTE;
  await act(async () => button(container, "Show more")!.click());
  await waitFor(() => rowsOf(container).length === 2 * THESES.length && count("holdings") > 1, "a later page meets an older server");
  await act(() => client.refetchQueries({ predicate: ({ queryKey }) => queryKey.includes("thesis-holdings") }));
  assert.doesNotMatch(allRows(container), POSITION, "neither for the first page nor for the later one");
  routes.holdings = { body: thesisHoldings([more[0]!]) };
  await act(() => client.refetchQueries({ predicate: ({ queryKey }) => queryKey.includes("thesis-holdings") }));
  await waitFor(() => POSITION.test(text(rowsOf(container)[THESES.length])), "the next answer speaks of it again");
});

test("the list's word goes six minutes after the server last said that it has no such request, however new the list is", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const { container, routes, client } = await tab(t, { holdings: NO_ROUTE, theses: LISTED });
  await waitFor(() => /Still holds/.test(allRows(container)), "the list's word");
  routes.holdings = refused("internal", 500);
  await act(async () => { t.mock.timers.tick(361_000); });
  await act(() => client.refetchQueries());
  assert.doesNotMatch(allRows(container), POSITION);
  await press(container, "Still holding");
  await waitFor(() => button(container, "Retry"), "it can't be told");
});

test("Still holding reads a list again that the reader took further, once an older server's word in it is too old", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const pages = (url: URL): Reply => ({ body: url.searchParams.has("before") ? { ...thesisFeed(), theses: THESES.slice(3) } : { ...thesisFeed([], "next"), theses: THESES.slice(0, 3) } });
  const { container, client, count } = await tab(t, { holdings: NO_ROUTE, theses: pages });
  await act(async () => (await waitFor(() => button(container, "Show more"), "the button")).click());
  await waitFor(() => rowsOf(container).length === THESES.length && /Still holds/.test(allRows(container)), "both pages");
  const before = count("theses");
  await act(async () => { t.mock.timers.tick(361_000); });
  // The request itself is tried again by the clock, which a test does not run.
  await act(() => client.refetchQueries({ predicate: ({ queryKey }) => queryKey.includes("thesis-holdings") }));
  assert.equal(count("theses"), before, "nobody asked for the list");
  await press(container, "Still holding");
  await waitFor(() => rowsOf(container).length === 2, "who holds, from the list read again");
  assert.equal(count("theses"), before + 2, "its two pages, once");
});

const press = (container: HTMLElement, name: string) => act(async () => [...container.querySelectorAll<HTMLElement>('[aria-label="Filter theses"] :is([role=radio], button)')].find((entry) => text(entry) === name)!.click());
const FEWER = THESES.slice(0, 3);
/** Top has them all and Newest one fewer, so each list is its own question. */
const twoLists = (url: URL) => ({ body: thesisFeed(url.searchParams.get("feed") === "new" ? FEWER : THESES) });
const askedAbout = (url: URL) => url.searchParams.get("theses")!.split(",").length;

// Fails if an answer is kept for a list the reader left: what was withdrawn in between would come back with it.
test("what was withdrawn on one list does not come back with another", async (t) => {
  const { container, routes } = await tab(t, { theses: twoLists });
  await waitFor(() => /Still holds/.test(text(rowsOf(container)[0])), "the positions");
  routes.holdings = { body: thesisHoldings([]) };
  await press(container, "Newest");
  await waitFor(() => rowsOf(container).length === FEWER.length && !/Still holds/.test(text(container)), "the withdrawal");
  let asked = 0;
  routes.holdings = () => { asked += 1; return new Promise<Reply>(() => undefined); };
  await press(container, "Top");
  await waitFor(() => rowsOf(container).length === THESES.length && asked === 1, "the first list, asked about again");
  assert.doesNotMatch(rowsOf(container).map(text).join(), /Still holds|Added|Sold/, "not from before the withdrawal");
});

test("an answer that comes after the reader left its list says nothing on the next one", async (t) => {
  let late: (reply: Reply) => void = () => {};
  const { container } = await tab(t, { theses: twoLists, holdings: (url) => askedAbout(url) === THESES.length ? new Promise<Reply>((done) => { late = done; }) : { body: thesisHoldings([]) } });
  await waitFor(() => rowsOf(container).length === THESES.length, "the first list");
  await press(container, "Newest");
  await waitFor(() => rowsOf(container).length === FEWER.length, "the second");
  await act(async () => late({ body: thesisHoldings() }));
  assert.doesNotMatch(rowsOf(container).map(text).join(), /Still holds|Added|Sold/);
});

test("another account is never shown what the one before was told, and its own late answer stays its own", async (t) => {
  const waiting: ((reply: Reply) => void)[] = [];
  const { container, routes, switchTo } = await tab(t, { holdings: { body: thesisHoldings([THESES[0]!]) } }, { signedIn: true });
  await waitFor(() => /Still holds/.test(text(rowsOf(container)[0])), "the first account's answer");
  routes.holdings = () => new Promise<Reply>((done) => { waiting.push(done); });
  await switchTo("did:other");
  await waitFor(() => waiting.length === 1, "the second account's question");
  assert.doesNotMatch(rowsOf(container).map(text).join(), /Still holds|Added|Sold/, "nobody told the second account anything");
  await switchTo("did:test");
  await waitFor(() => waiting.length === 2, "the first account's, asked again");
  await act(async () => waiting[0]!({ body: thesisHoldings([THESES[1]!]) }));
  assert.doesNotMatch(text(rowsOf(container)[1]), /Added/, "the second account's answer came late");
  await act(async () => waiting[1]!({ body: thesisHoldings([]) }));
  await waitFor(() => !/Still holds|Added|Sold/.test(rowsOf(container).map(text).join()), "the first account's newest answer");
});

test("what an author did goes when nobody has said it for six minutes, and Still holding then says it can't tell", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const { container, routes, client } = await tab(t);
  await waitFor(() => /Still holds/.test(text(rowsOf(container)[0])), "the positions");
  routes.holdings = refused("internal", 500);
  await act(() => client.refetchQueries());
  assert.match(text(rowsOf(container)[0]), /Still holds/, "one failure takes nothing away");
  await act(async () => { t.mock.timers.tick(361_000); });
  assert.doesNotMatch(rowsOf(container).map(text).join(), /Still holds|Added|Sold/);
  assert.equal(rowsOf(container).length, THESES.length, "the words stay");
  await act(async () => button(container, "Still holding")!.click());
  assert.doesNotMatch(text(container), /No shared holdings found/);
  routes.holdings = { body: thesisHoldings() };
  await act(async () => (await waitFor(() => button(container, "Retry"), "the failure")).click());
  await waitFor(() => rowsOf(container).length === 2, "who holds, asked again");
});

test("a visitor is offered no Following, and a coin nobody wrote about no filter", async (t) => {
  const { container } = await tab(t);
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
  const filter = (from: HTMLElement) => text(from.querySelector('[aria-label="Filter theses"]'));
  assert.equal(filter(container), "TopNewestStill holding");
  const quiet = await tab(t, { theses: { body: thesisFeed([]) } });
  await waitFor(() => /No theses yet/.test(text(quiet.container)), "the empty list");
  assert.equal(filter(quiet.container), "");
});

// This fails if a coin whose holders nobody counts (SUI) reads as broken: its holders are a 404, its theses an empty list.
test("only a coin known to have no counted holders reads a 404 as no theses yet", async (t) => {
  const missing: Routes = { theses: { body: thesisFeed([]) }, holders: refused("not_found", 404) };
  for (const coinType of [SUI_COIN_TYPE, listedType("BROOK")]) {
    const { container, count } = await tab(t, missing, { counted: true, coinType });
    await waitFor(() => /No theses yet/.test(text(container)), "the empty list");
    await waitFor(() => text(container.querySelector("output")) === "0", "the tab's number");
    assert.equal(count("holders"), 1, "the first answer is final");
    assert.equal(container.querySelector("[role=alert]"), null);
  }
  const failures: [Routes, string][] = [
    [{ ...missing, holders: { status: 503, body: null } }, SUI_COIN_TYPE],
    [missing, listedType("BELL")],
    [missing, `0x${"5a".repeat(32)}::sold::SOLD`],
  ];
  for (const [routes, coinType] of failures) {
    const { container } = await tab(t, routes, { counted: true, coinType });
    await waitFor(() => /Theses did not load/.test(text(container.querySelector("[role=alert]"))), `the failure of ${coinType}`);
    assert.equal(text(container.querySelector("output")), "", "no number for what did not load");
  }
});

/** Theses written on a launch before its coin had the box. */
const LAUNCH: Reply = { body: { launchId: FIXTURE_LAUNCH_ALPHA, theses: {
  state: "available", data: { items: FIXTURE_ALPHA_THESES.theses, nextCursor: null },
  provenance: { source: "replica", network: "mainnet", deployment: "5".repeat(64), checkpoint: 9, timestampMs: 1, observedAt: 2, lagMs: 1 },
} } };
const earlier = (container: HTMLElement) => waitFor(() => container.querySelector('[aria-label="Earlier theses"]'), "the older theses");

test("a launch's coin has the same box and list over its older theses, which stand alone when the list fails", async (t) => {
  const { container } = await tab(t, { launch: LAUNCH }, { launch: true, signedIn: true });
  await box(container);
  assert.equal((await earlier(container)).children.length, FIXTURE_ALPHA_THESES.theses.length);
  assert.equal(rowsOf(container).length, THESES.length);
  assert.equal(container.querySelectorAll("form").length, 1, "one way to post");
  const down = await tab(t, { launch: LAUNCH, theses: { status: 503, body: null } }, { launch: true, signedIn: true });
  await earlier(down.container);
  assert.equal(down.container.querySelector("textarea"), null);
});

test("a list that fails with nothing older says so beside Retry, which keeps its focus", async (t) => {
  const { container, routes, count } = await tab(t, { theses: { status: 503, body: null } });
  assert.match(text(await waitFor(() => container.querySelector("[role=alert]"), "the failure")), /Theses did not load/);
  const retry = button(container, "Retry")!;
  retry.focus();
  const asked = count("theses");
  await act(async () => retry.click());
  await waitFor(() => count("theses") > asked && !retry.hasAttribute("aria-disabled"), "the second failure");
  assert.ok(document.activeElement === retry && retry.isConnected);
  routes.theses = { body: thesisFeed() };
  await act(async () => retry.click());
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
});

for (const [page, next, focused] of [["the next page", thesisFeed(THESES.slice(3)), 3], ["an empty last page", thesisFeed([]), 2]] as const) {
  test(`${page} takes the focus of the button that asked for it`, async (t) => {
    const { container, routes, count } = await tab(t, { theses: { body: thesisFeed(THESES.slice(0, 3), "next") } });
    const more = await waitFor(() => button(container, "Show more"), "the button");
    more.focus();
    routes.theses = { body: next };
    await act(async () => more.click());
    await waitFor(() => count("theses") === 2 && document.activeElement === rowsOf(container)[focused]?.querySelector("article"), "the focus on the page");
  });
}

test("a live price that redraws the list before its next page is read leaves the focus for that page", async (t) => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const draw = (hasNextPage: boolean) => act(async () => root.render(
    <ThesisPages read={{ hasNextPage, isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage: () => undefined }}><article /></ThesisPages>));
  await draw(true);
  const more = button(container, "Show more")!;
  more.focus();
  await act(async () => more.click());
  await draw(true);
  assert.ok(document.activeElement === more);
  await draw(false);
  assert.ok(document.activeElement === container.querySelector("article"));
});

// Fails if a holder's name stands on beside what they hold and made while the holders cannot be read again.
test("an older thesis keeps its words and loses its name once the holders could not be read for six minutes", async (t) => {
  const { container, routes } = await tab(t, { theses: { body: thesisFeed([]) }, holders: { body: HOLDERS } });
  const kaito = () => /Kaito/.test(text(container));
  await waitFor(kaito, "who wrote it");
  const kept = [...container.querySelectorAll("li")].find(row => /Kaito/.test(row.textContent!))!;
  assert.match(kept.textContent!, /\$\d/);
  routes.holders = refused("unavailable", 503);
  const at = Date.now() + 361_000;
  t.mock.method(Date, "now", () => at);
  await waitFor(() => !kaito(), "the name to go");
  assert.match(text(container), /Unknown holder.*Volume keeps coming back/);
  assert.doesNotMatch(kept.textContent!, /\$\d/, "nor what they hold");
  assert.doesNotMatch(kept.innerHTML, /kaito/i);
});
