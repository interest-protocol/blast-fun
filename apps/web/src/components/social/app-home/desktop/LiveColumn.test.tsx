import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { HomeActivityStreamPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { UseSocialAccount } from "../../use-social-account.ts";
import type { LiveBy } from "../app-home-model.ts";

const { document } = installTestDom();
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { environmentManager } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("../../SignInGate.tsx");
const { SocialAccountContext } = await import("../../use-social-account.ts");
const { LiveColumn } = await import("./LiveColumn.tsx");
const { ThesesSide } = await import("./ThesesSide.tsx");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { ANSWER_TTL_MS, forgetTapeNames, learnTapeName, setTapeNamesEnabled } = await import("../../buy-alerts/tape-names.ts");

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

/** An answer as the shared cache hands it out, `ageMs` after the server wrote it. */
const said = (page: HomeActivityStreamPage, ageMs = 0) => Response.json({ ...page, clock_ms: Date.now() - ageMs }, { headers: { date: new Date(Date.now()).toUTCString() } });

async function side(t: TestContext, answer: (path: string, token: string | null) => Response | Promise<Response>, account: string | null = null, live: LiveBy | null = null, shows: RegExp | null = /MOON/) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (path: unknown, init?: RequestInit) => { reads += 1; return answer(String(path), new Headers(init?.headers).get("authorization")); });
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
  const show = async (id: string | null) => {
    const social = { status: id ? "ready" : "idle", account: id ? { account_id: id, wallets: [] } : null } as unknown as UseSocialAccount;
    await act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
      <SocialViewerProvider accountId={id} getAccessToken={id ? async () => id : undefined} signedIn={id !== null}>
        <SocialAccountContext value={social}>
          <LiveColumn board={null} guest={id === null} home={{ live, setLive: (next) => { live = next; void show(id); } }} latest={null} nowMs={NOW} on signIn={() => undefined} />
        </SocialAccountContext>
      </SocialViewerProvider>
    </AppRouterContext>)));
    await settle();
  };
  await show(account);
  if (shows) assert.match(container.textContent, shows);
  return {
    settle,
    show,
    text: () => container.textContent,
    row: () => container.querySelector("li")!.textContent,
    reads: () => reads,
    pass: async (ms: number) => { await act(async () => t.mock.timers.tick(ms)); await settle(); },
    hold: () => act(async () => { container.querySelector("ul")!.parentElement!.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })); }),
  };
}

test("a trader who went private leaves Live before their name lapses, also from a row the reader holds", async (t) => {
  let actor: object = MOONCAT;
  const { row, reads, pass, hold } = await side(t, () => said(pageOf(actor)));
  assert.match(row(), /mooncat/);
  await pass(ANSWER_TTL_MS - 2_000);
  assert.match(row(), /mooncat/, "read again, and still true");
  assert.equal(reads(), 2);
  await pass(17_000);
  assert.match(row(), /mooncat/, "past the first answer's time");
  await hold();
  actor = WALLET;
  await pass(ANSWER_TTL_MS - 25_000 + 1_000);
  await pass(ANSWER_TTL_MS);
  assert.doesNotMatch(row(), /mooncat/);
  assert.match(row(), /0x77…7777/);
});

test("the tape's word that a trade is nobody's reaches a held row that has left the list", async (t) => {
  let gone = false;
  const { row, pass, hold } = await side(t, () => said(gone ? { ...pageOf(MOONCAT), events: [] } : pageOf(MOONCAT)));
  await hold();
  gone = true;
  await pass(ANSWER_TTL_MS - 2_000);
  assert.match(row(), /mooncat/);
  await act(async () => learnTapeName("95:1:0:0", null, Date.now()));
  assert.doesNotMatch(row(), /mooncat/);
});

test("a name lapses when the list can't be read again, and names switched off and on don't bring it back", async (t) => {
  let busy = false;
  const { row, pass } = await side(t, () => busy ? Response.json({ error: "busy" }, { status: 503 }) : said(pageOf(MOONCAT)));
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

test("a name in an answer the cache had held for 25 s lapses 25 s sooner", async (t) => {
  let busy = false;
  const { row, pass } = await side(t, () => busy ? Response.json({ error: "busy" }, { status: 503 }) : said(pageOf(MOONCAT), 25_000));
  busy = true;
  await pass(ANSWER_TTL_MS - 25_000 - 1);
  assert.match(row(), /mooncat/);
  await pass(1);
  assert.doesNotMatch(row(), /mooncat/);
});

for (const [next, who] of [["other", "another account"], [null, "nobody"]] as const) {
  test(`what one account follows leaves the panel at once when ${who} is looking, also under the pointer`, async (t) => {
    const friend = pageOf({ ...MOONCAT, callsign: "friend" });
    const mine = { events: friend.events.map(({ coin: { coin_type, presale_id, symbol, name, icon_url, lifecycle }, ...event }) => ({ ...event, coin: { coin_type, presale_id, symbol, name, icon_url, lifecycle }, activity_id: "95:2:0:0", entry_id: "a:95:2:0:0" })), window: "24h", clock_ms: NOW, mode: "tape", as_of: friend.as_of };
    const { show, text, hold } = await side(t, (path, token) => {
      if (path.includes("/following/wallets")) return Response.json({ wallets: [], people: [] });
      if (path.includes("following")) return Response.json(token?.includes("first") ? mine : { ...mine, events: [] });
      return said(pageOf(WALLET));
    }, "first");
    assert.match(text(), /friend/);
    await hold();
    await show(next);
    assert.doesNotMatch(text(), /friend/);
    assert.match(text(), /0x77…7777/, "everyone's trades instead");
  });
}

/** One trade by someone the viewer follows, `ageMs` old. */
const followedPage = (ageMs: number) => {
  const { events, as_of } = pageOf({ ...MOONCAT, callsign: "friend" });
  return { events: events.map(({ coin: { coin_type, presale_id, symbol, name, icon_url, lifecycle }, ...event }) => ({ ...event, occurred_at_ms: NOW - ageMs, coin: { coin_type, presale_id, symbol, name, icon_url, lifecycle }, activity_id: "95:2:0:0", entry_id: "a:95:2:0:0" })), window: "24h", clock_ms: NOW, mode: "tape", as_of };
};
const answers = (followed: object) => (path: string) =>
  path.includes("/following/wallets") ? Response.json({ wallets: [], people: [] })
    : path.includes("following") ? Response.json(followed) : said(pageOf(WALLET));

test("Live opens on Following when somebody they follow traded today, on All otherwise, and always on what they picked", async (t) => {
  await t.test("traded today", async (t) => {
    const { text } = await side(t, answers(followedPage(60_000)), "first");
    assert.match(text(), /friend/);
    assert.doesNotMatch(text(), /0x77…7777/);
  });
  await t.test("nobody did", async (t) => {
    const { text } = await side(t, answers({ ...followedPage(0), events: [] }), "first");
    assert.match(text(), /0x77…7777/);
  });
  await t.test("whom they follow is not known yet", async (t) => {
    let here: (answer: Response) => void = () => {};
    const people = new Promise<Response>((resolve) => { here = resolve; });
    const { text, settle } = await side(t, (path) => path.includes("/following/wallets") ? people : answers({ ...followedPage(0), events: [] })(path), "first", null, null);
    assert.doesNotMatch(text(), /0x77…7777/, "All would jump to Following a moment later");
    here(Response.json({ wallets: [], people: [] }));
    await settle();
    assert.match(text(), /0x77…7777/);
  });
  await t.test("picked All", async (t) => {
    const { text } = await side(t, answers(followedPage(60_000)), "first", "all");
    assert.match(text(), /0x77…7777/);
  });
  await t.test("the read of who they follow failed", async (t) => {
    const { text } = await side(t, (path) => path.includes("following") ? Response.json({ error: "busy" }, { status: 503 }) : said(pageOf(WALLET)), "first");
    assert.match(text(), /0x77…7777/);
  });
});

test("the reader's own profit among the traders to follow hides with their balances, for the eye and the ear", async (t) => {
  const week = { window: "7d", as_of_ms: NOW, traders: [{ actor: MOONCAT, followers: 3, pnl_usd: "812.50" }, { actor: { ...MOONCAT, callsign: "other", path: "/@other" }, followers: 1, pnl_usd: "99.00" }] };
  t.mock.method(globalThis, "fetch", async () => Response.json(week));
  const queries = createTestQueryClient({ queries: { gcTime: 600_000 } });
  const container = document.body.appendChild(document.createElement("div"));
  container.dataset.blastUi = "";
  const root = createRoot(container);
  t.after(async () => { await act(async () => { setShellPref("amountsHidden", false); root.unmount(); }); container.remove(); queries.clear(); });
  const social = { status: "ready", account: { callsign: "mooncat", wallets: [] } } as unknown as UseSocialAccount;
  await act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <SocialViewerProvider signedIn={false}><SocialAccountContext value={social}><ThesesSide guest on signIn={() => undefined} /></SocialAccountContext></SocialViewerProvider>
  </AppRouterContext>)));
  await waitFor(() => /mooncat\+\$812/.test(container.textContent), "their own profit");
  await act(async () => setShellPref("amountsHidden", true));
  assert.match(container.textContent, /mooncat••••.*other\+\$99/);
  assert.doesNotMatch(container.innerHTML, /812/);
});

test("a trader to follow leaves with their profit when nobody has confirmed it for six minutes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let busy = false;
  const week = { window: "7d", as_of_ms: NOW, traders: [{ actor: MOONCAT, followers: 3, pnl_usd: "812.50" }] };
  t.mock.method(globalThis, "fetch", async () => busy ? Response.json({ error: "busy" }, { status: 503 }) : Response.json(week));
  const queries = createTestQueryClient({ queries: { gcTime: 600_000 } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); queries.clear(); });
  const pass = async (ms: number) => {
    await act(async () => t.mock.timers.tick(ms));
    for (let turn = 0; turn < 4; turn += 1) await act(async () => { await new Promise((resolve) => setImmediate(resolve)); t.mock.timers.tick(0); });
  };
  const show = (open: boolean) => act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <SocialViewerProvider signedIn={false}>
      {open && <ThesesSide guest on signIn={() => undefined} />}
    </SocialViewerProvider>
  </AppRouterContext>)));
  await show(true);
  await pass(0);
  assert.match(container.textContent, /mooncat\+\$812/);
  await pass(5 * 60_000 + 40_000);
  assert.match(container.textContent, /mooncat/, "said again since");
  busy = true;
  await pass(6 * 60_000);
  assert.doesNotMatch(container.textContent, /mooncat|812/);
  assert.match(container.textContent, /Traders to follow/, "the card keeps its place");
  busy = false;
  await pass(5 * 60_000);
  assert.match(container.textContent, /mooncat/);

  // Closed for longer than that and opened again: what it kept is never drawn, not even until the clock has looked.
  await show(false);
  busy = true;
  await pass(7 * 60_000);
  let drawn = "";
  const watch = new window.MutationObserver(() => { drawn += container.textContent; });
  watch.observe(container, { childList: true, subtree: true, characterData: true });
  await show(true);
  await pass(0);
  watch.disconnect();
  assert.match(drawn, /Traders to follow/);
  assert.doesNotMatch(drawn, /mooncat|812/);
});
