import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { CoinThesisReason } from "@blast/core/web/contracts/coin-theses.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { HOLDERS, LISTED_COIN, THESES, thesesPage, thesisEligibility, thesisRow, thesisStamp } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { makeQueryClient } = await import("#web/lib/query/client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { usePoolActivity } = await import("./PoolActivity.tsx");

type Reply = Readonly<{ status?: number; body: unknown; pending?: boolean }>;
type Routes = Readonly<{ theses?: Reply; author?: Reply; eligibility?: Reply; holders?: Reply; post?: Reply }>;

const SALE = `0x${"5".repeat(64)}`;
const NOT_SERVED: Reply = { status: 404, body: { error: { code: "not_found", message: "Not found" } } };
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
const trades = { rankable: [], recent: {}, unavailable: false, pending: true, retry() {} } as never;

function Theses({ sale }: Readonly<{ sale: boolean }>) {
  return usePoolActivity(LISTED_COIN, "MANIFEST", sale ? SALE : { trades, units: {} as never }).posts;
}

const PATHS: Readonly<Record<string, keyof Routes>> = {
  "/api/social/home/theses": "theses", "/api/social/home/holders": "holders",
  "/api/social/me/home/theses": "post", "/api/social/me/home/theses/eligibility": "eligibility",
};
const routeOf = (url: URL) => (url.searchParams.has("author") ? "author" : PATHS[url.pathname]);

/** The Theses tab over the app's own query client (its retries and rechecks included) and these answers. */
async function tab(t: TestContext, routes: Routes, { signedIn = false, sale = false } = {}) {
  const requests: string[] = [];
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
    const route = routeOf(url);
    requests.push(route ?? url.pathname);
    if (route === "post") bodies.push(JSON.parse(String(init?.body)));
    const reply = { holders: { body: HOLDERS }, ...routes }[route as keyof Routes] ?? NOT_SERVED;
    if (reply.pending) return new Promise<Response>(() => {});
    return Response.json(reply.body, { status: reply.status ?? 200 });
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = makeQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const render = (shown = true) => act(async () => root.render(
    <AppRouterContext value={router as never}>{withQueryClient(client,
      <SocialViewerProvider signedIn={signedIn} sessionIdentity="did:test" callsign={signedIn ? "jose" : null} getAccessToken={async () => "token"}>
        {shown ? <Theses sale={sale} /> : null}
      </SocialViewerProvider>)}</AppRouterContext>));
  await render();
  return { container, client, requests, bodies, render, count: (route: string) => requests.filter((entry) => entry === route).length };
}

const text = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const settled = (container: HTMLElement) => waitFor(() => container.textContent && !container.querySelector("[data-list-pending]"), "the theses");
/** Ids React generates differ between two trees of the same markup. */
const markup = (container: HTMLElement) => container.innerHTML.replace(/(?:base-ui-)?_r_\w+_/g, "id");
const button = (container: HTMLElement, name: string) => [...container.querySelectorAll("button")].find((entry) => text(entry) === name);
const rowsOf = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[aria-label="Theses"] > li')];

test("while the routes answer 404 the tab is today's holder theses, with one quiet request", async (t) => {
  const today = await tab(t, {}, { signedIn: true, sale: true });
  await settled(today.container);
  assert.deepEqual(today.requests, ["holders"], "a coin still in its sale asks nothing new");
  const expected = markup(today.container);

  for (const signedIn of [true, false]) {
    const dark = await tab(t, {}, { signedIn });
    await settled(dark.container);
    assert.equal(markup(dark.container), expected);
    assert.equal(dark.container.querySelector("form, textarea, [role=alert]"), null);
    assert.doesNotMatch(text(dark.container), /sign in|post/i);
    // Nothing in flight (a waiting retry counts), no recheck scheduled, and opened again the 404 stands.
    const [query] = dark.client.getQueryCache().findAll({ queryKey: queryKeys.home.coinTheses(LISTED_COIN) });
    assert.equal(query?.state.status, "error");
    assert.equal(dark.client.isFetching(), 0);
    assert.ok(query.observers.length > 0);
    for (const { options } of query.observers) {
      const interval = options.refetchInterval;
      assert.equal(typeof interval === "function" ? interval(query) : interval, false);
    }
    await dark.render(false);
    await dark.render();
    await settled(dark.container);
    assert.equal(markup(dark.container), expected);
    assert.deepEqual([...dark.requests].sort(), ["holders", "theses"], "one list request, no eligibility, no retry");
  }
});

test("the first load shows today's loading panel and nothing else", async (t) => {
  const pending = { body: null, pending: true };
  const today = await tab(t, { holders: pending }, { sale: true });
  const listed = await tab(t, { theses: pending }, { signedIn: true });
  assert.ok(listed.container.querySelector("[data-list-pending]"));
  assert.equal(markup(listed.container), markup(today.container));
});

test("a 404 with no holder theses reads as it does today", async (t) => {
  const holders = { body: { ...HOLDERS, holders: [] } };
  const today = await tab(t, { holders }, { sale: true });
  await settled(today.container);
  const dark = await tab(t, { holders }, { signedIn: true });
  await settled(dark.container);
  assert.equal(text(dark.container), "No holder theses yet");
  assert.equal(markup(dark.container), markup(today.container));
});

test("every row keeps a share cell, a value cell and a live line, whatever is missing", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage() } });
  await settled(container);
  const stamps = rowsOf(container).map((row) => [...row.querySelectorAll("button")].find((entry) => /^Position when posted/.test(text(entry)))!);
  assert.deepEqual(stamps.map((stamp) => [...stamp.querySelectorAll("span")].filter((cell) => !cell.children.length).map(text)), [
    ["Position when posted:", "1.2%", "$4.3K", "Still holds"],
    ["Position when posted:", "12%", "$43K", "Added 38% since"],
    ["Position when posted:", "0.08%", "", "Sold 40% since"],
    ["Position when posted:", "0.1%", "$458", "Exited"],
    ["Position when posted:", "<0.01%", "$0.36", "Wallets changed"],
    ["Position when posted:", "2.4%", "$8.3K", ""],
    ["Position when posted:", "No position", "Back in"],
    ["Position when posted:", "No position", "Traded before"],
  ]);
  assert.deepEqual(stamps.map((stamp) => stamp.querySelector("[data-k]")?.getAttribute("data-k") ?? null), ["up", "up", "down", "down", null, null, "up", null]);
  assert.equal(container.querySelectorAll("[aria-haspopup=menu]").length, 0);
  assert.match(text(container), /Volume keeps coming back/, "the theses on trades stay under it");
  assert.equal(text(container.querySelector("a[href*='signin'], a[href*='sign-in'], a")), "Sign in to post");
});

test("an author's earlier theses load once opened, each with its own stamp", async (t) => {
  const older = thesisRow(21, "mika_trades", { hoursAgo: 60, text: "Pool depth doubled this week.", stamp: thesisStamp(9_800_000), live: { state: "added", change_pct: 26 } });
  const { container, count } = await tab(t, { theses: { body: thesesPage() }, author: { body: thesesPage([THESES[0], older]) } });
  await settled(container);
  assert.equal(count("author"), 0);
  await act(async () => button(container, "2 earlier")!.click());
  const earlier = await waitFor(() => container.querySelector('[aria-label="Earlier theses"]'), "the earlier theses");
  assert.equal(earlier.children.length, 1, "the newest is not repeated");
  assert.match(text(earlier), /0\.9%.*\$3\.4K.*Added 26% since.*Pool depth doubled/);
  assert.equal(count("author"), 1);
});

test("a holder posts, and the thesis takes the top row with its stamp", async (t) => {
  const created = thesisRow(99, "jose", { name: "Jose", hoursAgo: 0, text: "Adding here.", earlier_count: undefined });
  const { container, bodies, count } = await tab(t, { theses: { body: thesesPage() }, eligibility: { body: thesisEligibility("holds") }, post: { status: 201, body: created } }, { signedIn: true });
  const field = await waitFor(() => container.querySelector("textarea"), "the box");
  assert.match(text(container.querySelector("form")), /Posting as Held 1\.2%.*\$4\.3K/);
  assert.equal(button(container, "Post")!.disabled, true);
  await act(async () => { setInputValue(field, "Adding here."); field.dispatchEvent(testEvent("input")); });
  assert.equal(button(container, "Post")!.disabled, false);
  await act(async () => { field.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  await waitFor(() => /Adding here/.test(text(rowsOf(container)[0])), "the new row");
  assert.deepEqual(bodies, [{ coin_type: LISTED_COIN, text: "Adding here." }]);
  assert.equal(rowsOf(container).length, THESES.length + 1);
  assert.equal(container.querySelector("textarea")!.value, "");
  assert.equal(count("post"), 1);
});

test("a refused post keeps the draft and says why", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage() }, eligibility: { body: thesisEligibility("holds") }, post: { status: 429, body: { error: { code: "thesis_limit", message: "limit" } } } }, { signedIn: true });
  const field = await waitFor(() => container.querySelector("textarea"), "the box");
  await act(async () => { setInputValue(field, "Fourth today."); field.dispatchEvent(testEvent("input")); });
  await act(async () => button(container, "Post")!.click());
  await waitFor(() => /You can post 3 theses on \$MANIFEST a day/.test(text(container.querySelector("form"))), "the reason");
  assert.equal(container.querySelector("textarea")!.value, "Fourth today.");
});

const REFUSALS: readonly (readonly [CoinThesisReason, RegExp, "link" | "note"])[] = [
  ["no_callsign", /Pick a callsign to post/, "link"],
  ["no_wallet", /Link a wallet to post/, "link"],
  ["syncing", /syncing/, "note"],
  ["not_found_trade", /We couldn’t find a trade of \$MANIFEST/, "note"],
];
for (const [reason, copy, kind] of REFUSALS) {
  test(`a viewer refused for ${reason} sees the ${kind} and no box`, async (t) => {
    const { container } = await tab(t, { theses: { body: thesesPage() }, eligibility: { body: thesisEligibility(reason) } }, { signedIn: true });
    const shown = await waitFor(() => copy.test(text(container)) && [...container.querySelectorAll("a, p[role=status]")].find((entry) => copy.test(text(entry))), "the refusal");
    assert.equal(shown.tagName, kind === "link" ? "A" : "P");
    assert.equal(container.querySelector("textarea"), null);
  });
}

test("an eligibility read that isn't served leaves the list without a box", async (t) => {
  const { container, count } = await tab(t, { theses: { body: thesesPage() } }, { signedIn: true });
  await waitFor(() => count("eligibility") === 1 && !container.querySelector('[aria-label="Checking your position"]'), "the refused read");
  assert.equal(container.querySelector("textarea, form"), null);
  assert.equal(rowsOf(container).length, THESES.length);
});

test("no theses at all is one sentence under the box", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage([]) }, holders: { body: { ...HOLDERS, holders: [] } } });
  await settled(container);
  assert.equal(text(container), "Sign in to postNo theses yet");
});
