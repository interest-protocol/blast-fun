import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import type { CoinThesisReason } from "@blast/core/web/contracts/coin-theses.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { HOLDERS, LISTED_COIN, PRIVATE_STAMP, THESES, THESES_NOW, thesesPage, thesisEligibility, thesisRow, thesisStamp } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { FIXTURE_ALPHA_THESES, FIXTURE_LAUNCH_ALPHA } from "../../../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { notifyShellPrefs } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { makeQueryClient } = await import("#web/lib/query/client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { usePoolActivity } = await import("./PoolActivity.tsx");
const { LaunchTheses } = await import("#web/components/launchpad/theses/LaunchTheses.tsx");

type Reply = Readonly<{ status?: number; body: unknown; after?: Promise<void> }>;
/** Read on every request, so a test can change an answer. */
type Routes = { theses?: Reply; author?: Reply; eligibility?: Reply; holders?: Reply; launch?: Reply; post?: Reply };

const SALE = `0x${"5".repeat(64)}`;
const NOT_SERVED: Reply = { status: 404, body: { error: { code: "not_found", message: "Not found" } } };
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
const trades = { rankable: [], recent: {}, unavailable: false, pending: true, retry() {} } as never;

function Theses({ sale }: Readonly<{ sale: boolean }>) {
  return usePoolActivity(LISTED_COIN, "MANIFEST", sale ? SALE : { trades, units: {} as never }).posts;
}

const PATHS: Readonly<Record<string, keyof Routes>> = {
  "/api/social/home/theses": "theses", "/api/social/home/holders": "holders",
  "/api/launchpad/theses": "launch", "/api/social/me/home/theses": "post", "/api/social/me/home/theses/eligibility": "eligibility",
};
const routeOf = (url: URL) => (url.searchParams.has("author") ? "author" : PATHS[url.pathname]);

/** The Theses tab over the app's own query client (its retries and rechecks included) and these answers. */
async function tab(t: TestContext, routes: Routes, { signedIn = false, sale = false, launch = false } = {}) {
  const requests: string[] = [];
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
    const route = routeOf(url);
    requests.push(route ?? url.pathname);
    if (route === "post") bodies.push(JSON.parse(String(init?.body)));
    const reply = { holders: { body: HOLDERS }, ...routes }[route as keyof Routes] ?? NOT_SERVED;
    await reply.after;
    return Response.json(reply.body, { status: reply.status ?? 200 });
  });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  // The app's retry policy, without its backoff.
  const client = makeQueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  let signingOut = false;
  const render = (shown = true) => act(async () => root.render(
    <AppRouterContext value={router as never}>{withQueryClient(client,
      <SocialViewerProvider signedIn={signedIn} sessionIdentity="did:test" callsign={signedIn ? "jose" : null} signingOut={signingOut} getAccessToken={async () => "token"}>
        {shown && launch ? <LaunchTheses launchId={FIXTURE_LAUNCH_ALPHA} coinType={LISTED_COIN} symbol="MANIFEST" /> : null}
        {shown && !launch ? <Theses sale={sale} /> : null}
      </SocialViewerProvider>)}</AppRouterContext>));
  await render();
  const signOut = () => { signingOut = true; return render(); };
  return { container, client, requests, bodies, render, signOut, count: (route: string) => requests.filter((entry) => entry === route).length };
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
  const pending = { body: null, after: new Promise<void>(() => {}) };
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
  const stamps = rowsOf(container).map((row) => row.querySelector<HTMLElement>(".stamp")!);
  assert.deepEqual(stamps.map((stamp) => [...stamp.querySelectorAll("span")].filter((cell) => !cell.children.length).map(text)), [
    ["Position when posted:", "1.2%", "$4.3K", "Still holds"],
    ["Position when posted:", "12.4%", "$43K", "Added 38% since"],
    ["Position when posted:", "0.08%", "", "Sold 40% since"],
    ["Position when posted:", "0.1%", "$458", "Exited"],
    ["Position when posted:", "Position private", ""],
    ["Position when posted:", "2.4%", "$8.3K", ""],
    ["Position when posted:", "No position", "Back in"],
    ["Position when posted:", "No position", "Traded before"],
  ]);
  assert.deepEqual(stamps.map((stamp) => stamp.querySelector("[data-k]")?.getAttribute("data-k") ?? null), ["up", "up", "down", "down", null, null, "up", null]);
  assert.equal(container.querySelectorAll("[aria-haspopup=menu]").length, 0);
  assert.equal(text(container.querySelector("a[href*='signin'], a[href*='sign-in'], a")), "Sign in to post");
});

test("a dust stamp keeps its live line quiet", async (t) => {
  const dust = thesisRow(1, "dust", { stamp: thesisStamp(1_050), live: { state: "added", change_pct: 9_999 } });
  const { container } = await tab(t, { theses: { body: thesesPage([dust]) } });
  await settled(container);
  assert.match(text(rowsOf(container)[0]), /Added 9,999% since/);
  assert.equal(rowsOf(container)[0]!.querySelector("[data-k=up]"), null);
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
  assert.equal(shownIn(container), "Position on your thesis: 1.2%$4.3KHolds now");
  assert.equal(button(container, "Post")!.disabled, true);
  await act(async () => { setInputValue(field, "Adding here."); field.dispatchEvent(testEvent("input")); });
  assert.equal(button(container, "Post")!.disabled, false);
  await act(async () => { field.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  await waitFor(() => /Adding here/.test(text(rowsOf(container)[0])), "the new row");
  assert.deepEqual(bodies, [{ coin_type: LISTED_COIN, text: "Adding here." }]);
  assert.equal(rowsOf(container).length, THESES.length + 1);
  assert.equal(container.querySelector("textarea")!.value, "");
  assert.equal(count("post"), 1);
  await waitFor(() => count("theses") === 2, "the list read again");
});

/** The position the box says the thesis will carry. */
const shownIn = (container: HTMLElement) => text(container.querySelector("form .stamp"));
/** What the field is described by: the position, then what stopped the words or the post. */
const said = (container: HTMLElement) => container.querySelector("textarea")!.getAttribute("aria-describedby")!.split(" ").map((id) => text(document.getElementById(id)));

async function write(container: HTMLElement, words: string) {
  const field = await waitFor(() => container.querySelector("textarea"), "the box");
  await act(async () => { setInputValue(field, words); field.dispatchEvent(testEvent("input")); });
  await act(async () => button(container, "Post")!.click());
}

const refused = (code: string, status = 409): Reply => ({ status, body: { error: { code, message: "no" } } });
const holding = (): Routes => ({ theses: { body: thesesPage() }, eligibility: { body: thesisEligibility("holds") } });

const POST_REFUSALS: readonly (readonly [string, string])[] = [
  ["thesis_limit", "3 theses per 24 hours."],
  ["coin_busy", "Busy now. Try again soon."],
  ["not_found", "Theses are closed here."],
  ["position_syncing", "Your wallets are syncing."],
  ["not_eligible", "For holders and past traders."],
];
for (const [code, copy] of POST_REFUSALS) {
  test(`a post refused for ${code} keeps the draft and the position in view`, async (t) => {
    const { container } = await tab(t, { ...holding(), post: refused(code) }, { signedIn: true });
    await write(container, "Adding here.");
    await waitFor(() => text(container.querySelector("form")).includes(copy), "the reason");
    assert.equal(container.querySelector("textarea")!.value, "Adding here.");
    // Post is still there to press, so what it will carry stays in view.
    assert.deepEqual(said(container), ["Position on your thesis: 1.2%$4.3KHolds now", copy]);
    assert.equal(button(container, "Post")!.disabled, false);
    assert.equal(container.querySelector(".err-code"), null);
    assert.ok(copy.length <= 29);
  });
}

for (const [name, reply, copy] of [
  ["an unexpected refusal", refused("service_unavailable", 503), "Couldn’t post. Try again. Code: service_unavailable."],
  ["an unreadable answer", { status: 503, body: null }, "Couldn’t post. Try again. Code: invalid_response."],
] as const) {
  test(`${name} shows its code, and takes the count's place until the next keystroke`, async (t) => {
    const { container } = await tab(t, { ...holding(), eligibility: { body: thesisEligibility("holds", PRIVATE_STAMP) }, post: reply }, { signedIn: true });
    await write(container, "a".repeat(240));
    await waitFor(() => container.querySelector(".err-code"), "the code");
    assert.deepEqual(said(container), [PRIVATE_BOX, copy]);
    assert.doesNotMatch(text(container.querySelector("form")), /\/280/);
    await act(async () => { const field = container.querySelector("textarea")!; setInputValue(field, "a".repeat(241)); field.dispatchEvent(testEvent("input")); });
    assert.deepEqual(said(container), [PRIVATE_BOX, ""]);
    assert.match(text(container.querySelector("form")), /241\/280/);
  });
}

for (const [code, reason, copy] of [["not_eligible", "not_found_trade", /We couldn’t find a trade/], ["position_syncing", "syncing", /still syncing/]] as const) {
  test(`${code} swaps the box for what stops them, and the draft comes back with it`, async (t) => {
    const routes: Routes = { ...holding(), post: refused(code) };
    const { container, client } = await tab(t, routes, { signedIn: true });
    await waitFor(() => container.querySelector("textarea"), "the box");
    routes.eligibility = { body: thesisEligibility(reason) };
    await write(container, "Adding here.");
    await waitFor(() => !container.querySelector("textarea") && copy.test(text(container.querySelector("p[role=status]"))), "what stops them");
    routes.eligibility = { body: thesisEligibility("holds") };
    await act(async () => client.refetchQueries({ queryKey: queryKeys.me.thesisEligibility("did:test", LISTED_COIN) }));
    const field = await waitFor(() => container.querySelector("textarea"), "the box again");
    assert.equal(field.value, "Adding here.");
  });
}

const LONG = "Volume comes back on every dip. ".repeat(9);
for (const [words, stopped, why] of [["Read https://example.com", "No links", /Links/], [LONG, "Too long", /280/], ["One line.\nAnd another.", "One line", /one line/]] as const) {
  test(`words that can't be posted say why on Post: ${stopped}`, async (t) => {
    const { container, count } = await tab(t, holding(), { signedIn: true });
    const field = await waitFor(() => container.querySelector("textarea"), "the box");
    await act(async () => { setInputValue(field, words); field.dispatchEvent(testEvent("input")); });
    assert.equal(button(container, stopped)!.disabled, true);
    assert.equal(button(container, "Post"), undefined);
    assert.equal(field.getAttribute("aria-invalid"), "true");
    assert.match(said(container)[1]!, why);
    await act(async () => { field.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
    assert.equal(count("post"), 0);
  });
}

test("the box's position opens its facts, and never posts", async (t) => {
  const { container, count } = await tab(t, holding(), { signedIn: true });
  const field = await waitFor(() => container.querySelector("textarea"), "the box");
  await act(async () => { setInputValue(field, "Adding here."); field.dispatchEvent(testEvent("input")); });
  await act(async () => container.querySelector<HTMLElement>("form button.stamp")!.click());
  await waitFor(() => /12\.4M MANIFEST/.test(text(document.body)), "the facts");
  assert.equal(count("post"), 0);
});

test("the count shows only near the end", async (t) => {
  const { container } = await tab(t, holding(), { signedIn: true });
  const field = await waitFor(() => container.querySelector("textarea"), "the box");
  const type = (words: string) => act(async () => { setInputValue(field, words); field.dispatchEvent(testEvent("input")); });
  await type("a".repeat(239));
  assert.doesNotMatch(text(container.querySelector("form")), /\/280/);
  await type("a".repeat(240));
  assert.match(text(container.querySelector("form")), /240\/280/);
});

const PRIVATE_BOX = "Position on your thesis: Position privateShows you hold or traded";
const BOXES: readonly (readonly [string, Reply, string])[] = [
  ["a past trader's", { body: thesisEligibility("traded") }, "Position on your thesis: No positionTraded before"],
  ["a zero with no known trade's", { body: thesisEligibility("traded", thesisStamp(0, { eligibility: null })) }, "Position on your thesis: No positionShows you hold or traded"],
  ["a private", { body: thesisEligibility("holds", PRIVATE_STAMP) }, PRIVATE_BOX],
];
for (const [whose, eligibility, shown] of BOXES) {
  test(`${whose} box shows what their thesis will`, async (t) => {
    const { container } = await tab(t, { theses: { body: thesesPage() }, eligibility }, { signedIn: true });
    await waitFor(() => container.querySelector("form"), "the box");
    assert.equal(shownIn(container), shown);
    assert.equal(said(container)[0], shown);
    // Hidden amounts have nothing here to hide.
    await act(async () => { container.setAttribute("data-amounts", "hidden"); notifyShellPrefs(); });
    assert.equal(shownIn(container), shown);
  });
}

test("a private row keeps the stamp's two lines, with nothing behind a tap", async (t) => {
  const rows = [thesisRow(1, "mika"), thesisRow(2, "reserved", { stamp: PRIVATE_STAMP, live: null }), thesisRow(3, "returner", { stamp: thesisStamp(0), live: null }),
    thesisRow(4, "newcomer", { stamp: thesisStamp(0, { eligibility: null }), live: null })];
  const { container } = await tab(t, { theses: { body: thesesPage(rows) } });
  await settled(container);
  const stamps = rowsOf(container).map((row) => row.querySelector<HTMLElement>(".stamp")!);
  assert.deepEqual(stamps.map(text), ["Position when posted: 1.2%$4.3KStill holds", "Position when posted: Position private", "Position when posted: No positionTraded before", "Position when posted: No position"]);
  assert.deepEqual(stamps.map((stamp) => stamp.tagName), ["BUTTON", "SPAN", "BUTTON", "BUTTON"]);
  assert.deepEqual(stamps.map((stamp) => stamp.childElementCount), [3, 3, 3, 3], "the live line keeps its slot");
});

const MIKA = thesisRow(1, "mika", { hoursAgo: 2, earlier_count: 1 });
const MIKA_OLDER = thesisRow(21, "mika", { hoursAgo: 60, text: "Pool depth doubled.", stamp: thesisStamp(9_800_000) });
const hide = (row: typeof MIKA) => ({ ...row, stamp: PRIVATE_STAMP, live: null });
const stampsIn = (container: HTMLElement) => [...rowsOf(container)[0]!.querySelectorAll(".stamp")].map(text);
const PRIVATE_LINE = "Position when posted: Position private";

test("a refetch that says private clears the figures, open popover and earlier rows included, and one that says shared brings them back", async (t) => {
  const routes: Routes = { theses: { body: thesesPage([MIKA]) }, author: { body: thesesPage([MIKA, MIKA_OLDER]) } };
  const { container, client } = await tab(t, routes);
  await settled(container);
  await act(async () => button(container, "1 earlier")!.click());
  await waitFor(() => stampsIn(container).length === 2, "the earlier row");
  await act(async () => rowsOf(container)[0]!.querySelector<HTMLElement>("button.stamp")!.click());
  await waitFor(() => /12\.4M MANIFEST/.test(text(document.body)), "the open facts");
  const shared = stampsIn(container);
  const refetch = () => act(async () => client.refetchQueries({ queryKey: queryKeys.home.coinTheses(LISTED_COIN) }));

  routes.theses = { body: thesesPage([hide(MIKA)]) };
  routes.author = { body: thesesPage([hide(MIKA), hide(MIKA_OLDER)]) };
  await refetch();
  await waitFor(() => stampsIn(container).every((stamp) => stamp === PRIVATE_LINE), "both stamps private");
  assert.equal(stampsIn(container).length, 2);
  await waitFor(() => !/12\.4M|9\.8M|\$4\.3K/.test(text(document.body)), "no figure left, in the popover either");
  assert.equal(document.querySelector("dl"), null, "the popover closed");

  routes.theses = { body: thesesPage([MIKA]) };
  routes.author = { body: thesesPage([MIKA, MIKA_OLDER]) };
  await refetch();
  await waitFor(() => stampsIn(container).every((stamp, index) => stamp === shared[index]), "both stamps shared again");
  assert.equal(document.querySelector("dl"), null, "the popover stays closed");
  await act(async () => rowsOf(container)[0]!.querySelector<HTMLElement>("button.stamp")!.click());
  await waitFor(() => /12\.4M MANIFEST/.test(text(document.body)), "the facts open again");
});

test("an author's own list that says private also corrects the row above it", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage([MIKA]) }, author: { body: thesesPage([hide(MIKA), MIKA_OLDER]) } });
  await settled(container);
  assert.match(stampsIn(container)[0]!, /1\.2%/);
  await act(async () => button(container, "1 earlier")!.click());
  await waitFor(() => stampsIn(container)[0] === PRIVATE_LINE, "the row");
  assert.match(stampsIn(container)[1]!, /0\.9%/, "the older one is still shared");
});

/** The two reads of MIKA, each answered when told to, at its own time. */
async function race(t: TestContext) {
  const routes: Routes = { theses: { body: pageAt(T, MIKA) }, author: { body: pageAt(T, MIKA, MIKA_OLDER) } };
  const { container, client } = await tab(t, routes);
  await settled(container);
  await act(async () => button(container, "1 earlier")!.click());
  await waitFor(() => stampsIn(container).length === 2, "the earlier row");
  const read = async (which: "theses" | "author", ...page: Parameters<typeof pageAt>) => {
    routes[which] = { body: pageAt(...page) };
    const queryKey = which === "author" ? queryKeys.home.coinTheses(LISTED_COIN, "mika") : queryKeys.home.coinTheses(LISTED_COIN);
    await act(async () => client.refetchQueries({ queryKey, exact: true }));
  };
  const row = (shown: RegExp, what: string) => waitFor(() => shown.test(stampsIn(container)[0]!), what);
  return { read, row, stamps: () => stampsIn(container) };
}
const T = THESES_NOW;
const pageAt = (at: number | null, ...theses: (typeof MIKA)[]) => ({ ...thesesPage(theses), as_of: at === null ? null : { checkpoint: 1, timestamp_ms: at, lag_ms: 0 } });

for (const order of [["author", "theses"], ["theses", "author"]] as const) {
  test(`an older page never shows figures a newer read hid: ${order.join(", then ")}`, async (t) => {
    const { read, row, stamps } = await race(t);
    for (const which of order) {
      if (which === "author") await read("author", T + 20, hide(MIKA), hide(MIKA_OLDER));
      else await read("theses", T + 10, MIKA);
    }
    await row(/Position private/, "the row");
    assert.deepEqual(stamps(), [PRIVATE_LINE, PRIVATE_LINE]);
    await read("theses", T + 30, MIKA);
    await row(/1\.2%/, "the figures of a newer read");
    assert.equal(stamps()[1], PRIVATE_LINE, "the older thesis waits for its own");
  });
}

test("two reads with no time to compare stay private until the one that hid it says otherwise", async (t) => {
  const { read, row, stamps } = await race(t);
  await read("author", null, hide(MIKA), MIKA_OLDER);
  await read("theses", T + 30, MIKA);
  await row(/Position private/, "the row");
  await read("theses", null, MIKA);
  assert.equal(stamps()[0], PRIVATE_LINE);
  await read("author", null, MIKA, MIKA_OLDER);
  await row(/1\.2%/, "the figures");
});

test("a list with no time that hid a thesis, then lists a newer one, lets a newer read show it", async (t) => {
  const { read, stamps } = await race(t);
  await read("theses", null, hide(MIKA));
  const newer = { ...MIKA, thesis_id: thesisRow(30, "mika").thesis_id, created_at_ms: MIKA.created_at_ms + 60_000, text: "Newer." };
  await read("theses", T + 10, newer);
  await waitFor(() => stamps().length === 3, "the thesis under the newer one");
  assert.equal(stamps()[1], PRIVATE_LINE, "its own list is older");
  await read("author", T + 20, newer, MIKA, MIKA_OLDER);
  await waitFor(() => /1\.2%/.test(stamps()[1]!), "the figures");
});

test("a thesis read as private stays so when it moves under a newer one", async (t) => {
  const routes: Routes = { theses: { body: thesesPage([MIKA]) }, author: { body: thesesPage([MIKA, MIKA_OLDER]) } };
  const { container, client } = await tab(t, routes);
  await settled(container);
  await act(async () => button(container, "1 earlier")!.click());
  await waitFor(() => stampsIn(container).length === 2, "the earlier row");
  await act(async () => button(container, "1 earlier")!.click());
  const refetchList = () => act(async () => client.refetchQueries({ queryKey: queryKeys.home.coinTheses(LISTED_COIN), exact: true }));
  routes.theses = { body: thesesPage([hide(MIKA)]) };
  await refetchList();
  await waitFor(() => stampsIn(container)[0] === PRIVATE_LINE, "the row");
  routes.theses = { body: thesesPage([thesisRow(30, "mika", { hoursAgo: 1, earlier_count: 2 })]) };
  routes.author = { body: null, after: new Promise<void>(() => {}) };
  await refetchList();
  await act(async () => (await waitFor(() => button(container, "2 earlier"), "the newer row")).click());
  assert.equal(stampsIn(container)[1], PRIVATE_LINE, "before its own list is read again");
});

test("a posted thesis takes the page's stamp, and a page that drops it later does not bring the old one back", async (t) => {
  const created = thesisRow(99, "jose", { hoursAgo: 0, text: "Adding here.", earlier_count: undefined });
  const routes: Routes = { ...holding(), theses: { body: thesesPage([MIKA]) }, post: { status: 201, body: created } };
  const { container, client, count } = await tab(t, routes, { signedIn: true });
  await waitFor(() => container.querySelector("textarea"), "the box");
  routes.eligibility = { body: thesisEligibility("holds", PRIVATE_STAMP) };
  await write(container, "Adding here.");
  await waitFor(() => /1\.2%/.test(stampsIn(container)[0]!) && /Adding here/.test(text(rowsOf(container)[0])), "the posted row");
  await waitFor(() => shownIn(container) === PRIVATE_BOX, "the box read again");
  assert.equal(count("eligibility"), 2);
  const refetch = () => act(async () => client.refetchQueries({ queryKey: queryKeys.home.coinTheses(LISTED_COIN) }));
  routes.theses = { body: thesesPage([hide(created), MIKA]) };
  await refetch();
  await waitFor(() => stampsIn(container)[0] === PRIVATE_LINE, "the page's stamp");
  routes.theses = { body: thesesPage([MIKA]) };
  await refetch();
  await waitFor(() => rowsOf(container).length === 1, "the thesis gone");
  assert.doesNotMatch(text(container), /Adding here/);
});

test("a just-posted row clears too when its author's own list says private", async (t) => {
  const created = { ...MIKA, thesis_id: thesisRow(99, "mika").thesis_id, text: "Adding here.", created_at_ms: MIKA.created_at_ms + 60_000, earlier_count: undefined };
  const routes: Routes = { ...holding(), theses: { body: thesesPage([MIKA]) }, post: { status: 201, body: created }, author: { body: thesesPage([hide(created), hide(MIKA)]) } };
  const { container, client } = await tab(t, routes, { signedIn: true });
  await write(container, "Adding here.");
  const earlier = await waitFor(() => button(container, "2 earlier"), "the posted row");
  assert.match(stampsIn(container)[0]!, /1\.2%/);
  await act(async () => earlier.click());
  await waitFor(() => stampsIn(container).length === 2 && stampsIn(container).every((stamp) => stamp === PRIVATE_LINE), "every stamp private");
  assert.match(text(rowsOf(container)[0]), /Adding here/, "the list has yet to carry the post");
  // An older list that carries the post with its figures lands last.
  routes.theses = { body: pageAt(T - 10, { ...created, earlier_count: 1 }) };
  await act(async () => client.refetchQueries({ queryKey: queryKeys.home.coinTheses(LISTED_COIN), exact: true }));
  await waitFor(() => button(container, "1 earlier"), "the list's own row");
  assert.equal(stampsIn(container)[0], PRIVATE_LINE);
});

test("a thesis posted as private shows no figures", async (t) => {
  const created = hide(thesisRow(99, "jose", { hoursAgo: 0, text: "Adding here.", earlier_count: undefined }));
  const { container } = await tab(t, { ...holding(), eligibility: { body: thesisEligibility("traded", PRIVATE_STAMP) }, post: { status: 201, body: created } }, { signedIn: true });
  await write(container, "Adding here.");
  await waitFor(() => /Adding here/.test(text(rowsOf(container)[0])), "the new row");
  assert.deepEqual(stampsIn(container), [PRIVATE_LINE]);
});

test("hidden amounts hide the position in the box", async (t) => {
  const { container } = await tab(t, holding(), { signedIn: true });
  await waitFor(() => container.querySelector("form"), "the box");
  assert.match(shownIn(container), /1\.2%/);
  await act(async () => { container.setAttribute("data-amounts", "hidden"); notifyShellPrefs(); });
  assert.equal(shownIn(container), `Position on your thesis: ${HIDDEN_AMOUNT}Shows your size`);
  assert.equal(container.querySelector("form button.stamp"), null, "no figures behind a tap");
});

const REFUSALS: readonly (readonly [CoinThesisReason, RegExp, "link" | "note"])[] = [
  ["no_callsign", /Pick a callsign to post/, "link"],
  ["no_wallet", /Link a wallet to post/, "link"],
  ["syncing", /syncing/, "note"],
  ["not_found_trade", /We couldn’t find a trade of \$MANIFEST/, "note"],
  ["unknown", /We couldn’t confirm your trades of \$MANIFEST yet/, "note"],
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

test("an account still being set up is asked for a callsign", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage() }, eligibility: refused("account_required") }, { signedIn: true });
  const link = await waitFor(() => [...container.querySelectorAll("a")].find((entry) => text(entry) === "Pick a callsign to post"), "the link");
  assert.ok(link);
  assert.equal(container.querySelector("textarea"), null);
});

for (const [name, reply] of [["a 5xx", { status: 503, body: null }], ["a 5xx refusal", refused("unavailable", 503)]] as const) {
  test(`${name} on eligibility keeps the box's place, then heals`, async (t) => {
    const routes: Routes = { theses: { body: thesesPage() }, eligibility: reply };
    const { container, client } = await tab(t, routes, { signedIn: true });
    const queryKey = queryKeys.me.thesisEligibility("did:test", LISTED_COIN);
    await waitFor(() => client.getQueryState(queryKey)?.status === "error", "the failed read");
    const waitsEmpty = () => container.firstElementChild?.className === "box" && container.firstElementChild.childElementCount === 0;
    await waitFor(waitsEmpty, "the empty box");
    let answer = () => {};
    routes.eligibility = { body: thesisEligibility("holds"), after: new Promise((resolve) => { answer = resolve; }) };
    await act(async () => void client.refetchQueries({ queryKey }));
    assert.equal(client.getQueryState(queryKey)?.status, "pending");
    assert.ok(waitsEmpty(), "no shimmer while it is asked again");
    await act(async () => answer());
    await waitFor(() => container.querySelector("textarea"), "the box");
  });
}

test("signing out keeps the box's place", async (t) => {
  const { container, signOut } = await tab(t, holding(), { signedIn: true });
  const form = await waitFor(() => container.querySelector("form"), "the box");
  const box = form.className;
  await signOut();
  assert.equal(container.querySelector("form"), null);
  assert.equal(container.firstElementChild?.className, box);
});

test("a list that fails with a 5xx leaves the holder theses in place until the next visit", async (t) => {
  const today = await tab(t, {}, { sale: true });
  await settled(today.container);
  const routes: Routes = { theses: { status: 503, body: null } };
  const { container, client, render } = await tab(t, routes, { signedIn: true });
  const queryKey = queryKeys.home.coinTheses(LISTED_COIN);
  await waitFor(() => client.getQueryState(queryKey)?.status === "error", "the failed read");
  assert.equal(markup(container), markup(today.container));
  const [query] = client.getQueryCache().findAll({ queryKey });
  assert.deepEqual(query?.observers.map(({ options }) => options.refetchInterval), [false], "never asked on a timer");
  routes.theses = { body: thesesPage() };
  await act(async () => client.refetchQueries({ queryKey }));
  assert.equal(client.getQueryState(queryKey)?.status, "success");
  assert.equal(markup(container), markup(today.container), "nothing lands above what is being read");
  await render(false);
  await render();
  assert.equal(rowsOf(container).length, THESES.length);
});

test("a list still failing is asked again on the next visit", async (t) => {
  const routes: Routes = { theses: { status: 503, body: null } };
  const { container, client, render } = await tab(t, routes);
  await waitFor(() => client.getQueryState(queryKeys.home.coinTheses(LISTED_COIN))?.status === "error", "the failed read");
  await render(false);
  routes.theses = { body: thesesPage() };
  await render();
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
});

test("a slow list gives way to the holder theses, and stays out of their way", async (t) => {
  const today = await tab(t, {}, { sale: true });
  await settled(today.container);
  let answer = () => {};
  const { container, client } = await tab(t, { theses: { body: thesesPage(), after: new Promise((resolve) => { answer = resolve; }) } }, { signedIn: true });
  assert.ok(container.querySelector("[data-list-pending]"));
  await settled(container);
  assert.equal(markup(container), markup(today.container));
  await act(async () => answer());
  await waitFor(() => client.getQueryState(queryKeys.home.coinTheses(LISTED_COIN))?.status === "success", "the late answer");
  assert.equal(markup(container), markup(today.container));
});

test("a slow list still lands on a coin with no holder theses", async (t) => {
  let answer = () => {};
  const { container } = await tab(t, { holders: { body: { ...HOLDERS, holders: [] } }, theses: { body: thesesPage(), after: new Promise((resolve) => { answer = resolve; }) } });
  const opened = performance.now();
  await waitFor(() => performance.now() - opened > 2_100, "the wait for the list to run out");
  assert.equal(rowsOf(container).length, 0);
  assert.doesNotMatch(text(container), /No .*theses/, "nothing is called empty while the list is asked");
  await act(async () => answer());
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
});

test("holder theses under the list take its columns, rank behind the tap", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage() } });
  await settled(container);
  const list = await waitFor(() => container.querySelector('[aria-label="Holder theses"]'), "the holder theses");
  assert.deepEqual([...list.children].map((row) => text([...row.querySelectorAll("button")].find((entry) => /^Position now/.test(text(entry))))),
    ["Position now: 1.2%$1.5KHolds now", "Position now: 0.08%$14Holds now"]);
  assert.equal(list.querySelector("[data-k]"), null, "quiet, unlike a live line");
  assert.doesNotMatch(text(list), /Holder #|of supply/);
});

test("earlier theses that fail say so beside Retry", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage() } });
  await settled(container);
  await act(async () => button(container, "2 earlier")!.click());
  const note = await waitFor(() => [...container.querySelectorAll("[role=status]")].find((entry) => /Couldn’t load earlier theses/.test(text(entry))), "the reason");
  assert.equal(text(note.querySelector("button")), "Retry");
});

test("no theses at all is one sentence under the box", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage([]) }, holders: { body: { ...HOLDERS, holders: [] } } });
  await settled(container);
  assert.equal(text(container), "Why $MANIFEST?Sign in to postNo theses yet");
});

/** Theses written on a launch before its coin had the box. */
const LAUNCH: Reply = { body: { launchId: FIXTURE_LAUNCH_ALPHA, theses: {
  state: "available", data: { items: FIXTURE_ALPHA_THESES.theses, nextCursor: null },
  provenance: { source: "replica", network: "mainnet", deployment: "5".repeat(64), checkpoint: 9, timestampMs: 1, observedAt: 2, lagMs: 1 },
} } };

test("a launch's coin has the same box and list, over the theses written before them", async (t) => {
  const { container } = await tab(t, { theses: { body: thesesPage() }, launch: LAUNCH, eligibility: { body: thesisEligibility("holds") } }, { launch: true, signedIn: true });
  await waitFor(() => container.querySelector("textarea") && container.querySelector('[aria-label="Earlier theses"]'), "the box and the older theses");
  assert.equal(container.querySelector("textarea")!.getAttribute("placeholder"), "Why $MANIFEST?");
  assert.equal(container.querySelectorAll('[aria-label="Theses"] > li').length, THESES.length);
  assert.equal(container.querySelectorAll('[aria-label="Earlier theses"] > li').length, FIXTURE_ALPHA_THESES.theses.length);
  assert.equal(container.querySelectorAll("form").length, 1, "one way to post");
});

test("while the server refuses theses on a launch's coin, its older ones stand alone", async (t) => {
  const { container } = await tab(t, { launch: LAUNCH }, { launch: true, signedIn: true });
  await waitFor(() => container.querySelector('[aria-label="Earlier theses"]'), "the older theses");
  assert.equal(container.querySelector("textarea"), null);
  assert.equal(container.querySelectorAll('[aria-label="Earlier theses"] > li').length, FIXTURE_ALPHA_THESES.theses.length);
});

test("a refusal forgets the list, so a later outage cannot bring the box back", async (t) => {
  const routes: Routes = { launch: LAUNCH, theses: { body: thesesPage() } };
  const { container, client, render } = await tab(t, routes, { launch: true });
  const queryKey = queryKeys.home.coinTheses(LISTED_COIN);
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
  const refetch = (reply: Reply) => { routes.theses = reply; return act(async () => client.refetchQueries({ queryKey })); };
  const olderAlone = () => rowsOf(container).length === 0 && !/Sign in to post/.test(text(container)) && !!container.querySelector('[aria-label="Earlier theses"]');
  await refetch(NOT_SERVED);
  await waitFor(olderAlone, "the older theses alone");
  await render(false);
  await refetch({ status: 503, body: null });
  await render();
  await waitFor(olderAlone, "still the older theses alone");
});

test("a list that fails on a coin with nothing older says so beside Retry, which keeps its focus", async (t) => {
  const routes: Routes = { theses: { status: 503, body: null }, holders: { body: { ...HOLDERS, holders: [] } } };
  const { container, count } = await tab(t, routes);
  const alert = await waitFor(() => container.querySelector("[role=alert]"), "the failure");
  assert.match(text(alert), /Theses unavailable/);
  const retry = button(container, "Retry")!;
  retry.focus();
  const asked = count("theses");
  await act(async () => retry.click());
  await waitFor(() => count("theses") > asked && !retry.hasAttribute("aria-disabled"), "the second failure");
  assert.ok(document.activeElement === retry && retry.isConnected);
  routes.theses = { body: thesesPage() };
  await act(async () => retry.click());
  await waitFor(() => rowsOf(container).length === THESES.length, "the theses");
});

for (const [page, next, reply, focused] of [
  ["a page with more behind it", "its first thesis", thesesPage(THESES.slice(3), "more"), 3],
  ["the last page", "its first thesis", thesesPage(THESES.slice(3)), 3],
  ["an empty last page", "the last thesis shown", thesesPage([]), 2],
] as const) {
  test(`${page} takes the focus of the button that asked for it to ${next}`, async (t) => {
    const routes: Routes = { theses: { body: thesesPage(THESES.slice(0, 3), "next") } };
    const { container, count } = await tab(t, routes);
    await settled(container);
    const more = button(container, "Show more")!;
    more.focus();
    routes.theses = { body: reply };
    await act(async () => more.click());
    await waitFor(() => count("theses") === 2 && document.activeElement !== more, "the page");
    assert.ok(document.activeElement === rowsOf(container)[focused]!.querySelector("article"));
  });
}
