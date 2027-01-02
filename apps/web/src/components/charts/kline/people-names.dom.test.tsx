import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { FIXTURE_NOW } from "../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("./KLineCoinChart.tsx");
const { MinTrade } = await import("./marker-filter.ts");
const { WalletTradesProvider, usePublishWalletTrades } = await import("#web/components/launchpad/activity/wallet-trades.tsx");

const HOUR = 3_600_000;
const START = Math.floor(FIXTURE_NOW / HOUR) * HOUR - 47 * HOUR;
const wallet = (index: number) => `0x${index.toString(16).padStart(64, "0")}`;
const SOURCES: DrawnSeries[] = [{ source: "venue", page: { poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "1h", migration: null,
  candles: Array.from({ length: 48 }, (_, bar) => ({ bucketStart: START + bar * HOUR, open: "100", high: "104", low: "96", close: "101", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 1, trades: 2 })) } }];
const row = (id: number, trader: number, bar: number, usd = 500, kind = "venue_buy") => ({
  position: `${id}:0:0:0`, actor: wallet(trader), timestampMs: START + bar * HOUR + 60_000, kind, volumeUsd: String(usd), labels: [],
  amounts: { quote: BigInt(usd) * 1_000_000_000n, meme: 1_000_000_000n },
}) as unknown as ActivityRow;
/** Five faces along the view; the third mark holds a second, smaller trader. */
const ROWS = [row(1, 1, 4), row(2, 2, 13), row(3, 3, 22), row(4, 4, 22, 200), row(5, 5, 31), row(6, 1, 40)];
const NAMED = new Map([[wallet(1), "mika"], [wallet(3), "rui"], [wallet(4), "kato"]]);

const { TRADER_PROFILES_QUERY } = await import("#web/components/launchpad/activity/trader-profiles.ts");
const { ShowFollowedTrades } = await import("./chart-coin.ts");
const { setPageReader } = await import("#web/components/social/page-reader.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const viewer = (own?: string | null) => own === null ? { status: "loading", account: null, refresh() {} } as never : ({ status: "ready", account: { account_id: "viewer", callsign: "maralin", avatar_url: null, wallets: own ? [{ address: own }] : [] }, refresh() {} }) as never;
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");

type Asked = readonly { address: string; timestampMs: number }[];
const names = (traders: Asked) => Response.json(Object.fromEntries(traders.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, NAMED.has(address) ? { callsign: NAMED.get(address), avatarUrl: null } : null])));

function Published({ rows }: Readonly<{ rows: readonly ActivityRow[] }>) {
  usePublishWalletTrades(rows);
  return null;
}

function openChart(t: TestContext, answer: (traders: Asked) => Response | Promise<Response> = names) {
  const { window, document } = dom;
  t.mock.method(Date, "now", () => FIXTURE_NOW);
  for (const [side, size] of [["clientWidth", 1_000], ["offsetWidth", 1_000], ["clientHeight", 460], ["offsetHeight", 460]] as const) t.mock.getter(window.HTMLElement.prototype, side, () => size);
  const asked: Asked[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo) => {
    const url = new URL(String(input), "https://blast.fun");
    if (url.pathname !== "/api/social/home/trader-profiles") return new Response(null, { status: 404 });
    const traders = JSON.parse(url.searchParams.get("traders")!) as Asked;
    asked.push(traders);
    return answer(traders);
  });
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const show = (rows: readonly ActivityRow[], { traders = true, coin = "a", follows, own }: { traders?: boolean; coin?: string; follows?: readonly string[]; own?: string | null } = {}) => act(async () => {
    client.setQueryData(queryKeys.me.followingWallets("viewer"), { wallets: follows ?? [], people: [] });
    root.render(withQueryClient(client, <SocialViewerProvider signedIn={!!follows} getAccessToken={async () => "token"}><SocialAccountContext value={viewer(own)}><ShowFollowedTrades value={!!follows}>
    <WalletTradesProvider key={coin} deployer={null}><Published rows={rows} /><MinTrade value={{ value: 100, set() {} }}>
      <KLineCoinChart sources={SOURCES} interval="1h" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders={traders} />
    </MinTrade></WalletTradesProvider></ShowFollowedTrades></SocialAccountContext></SocialViewerProvider>));
  });
  /** Real time in which nothing may be asked: the chart counts 300 ms of rest. */
  const pass = async (ms: number) => { const until = performance.now() + ms; await waitFor(() => performance.now() >= until, "time to pass"); };
  const marks = () => [...container.querySelectorAll<HTMLElement>("[data-traders]")];
  const says = () => marks().map((mark) => mark.getAttribute("aria-label")!.split(" · ").at(-1));
  const boxes = () => marks().map(({ style }) => [style.left, style.top, style.width, style.height]);
  const chart = () => init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  return { client, asked, show, pass, marks, says, boxes, chart };
}

test("one read names every face in view, once the view stands still, and nothing moves as they come", async (t) => {
  const held = Promise.withResolvers<void>();
  const { asked, show, pass, marks, says, boxes } = openChart(t, async (traders) => { await held.promise; return names(traders); });
  await show(ROWS);
  await waitFor(() => marks().length === 5, "the marks", 3_000);
  await waitFor(() => asked.length === 1, "the ask", 3_000);
  const before = boxes();
  held.resolve();
  await waitFor(() => says()[0] === "@mika", "the first face", 3_000);
  assert.deepEqual(asked, [[
    { address: wallet(1), timestampMs: ROWS[0]!.timestampMs }, { address: wallet(2), timestampMs: ROWS[1]!.timestampMs },
    { address: wallet(3), timestampMs: ROWS[2]!.timestampMs }, { address: wallet(5), timestampMs: ROWS[4]!.timestampMs },
  ]], "each wallet once, at its first trade there, and not the trader behind another's face");
  assert.deepEqual(says(), ["@mika", "0x0000…0002", "led by @rui", "0x0000…0005", "@mika"]);
  assert.deepEqual(boxes(), before);

  // A trade that joins a mark, a new mark by someone known, and wallets known to have no name: nothing more to ask.
  await show([...ROWS, row(7, 5, 31, 300), row(8, 2, 45)]);
  await pass(700);
  assert.equal(asked.length, 1, "no repeat, also for the wallets without a name");

  await act(async () => marks()[2]!.click());
  await waitFor(() => asked.length === 2, "the ask for the rest of an open card", 2_000);
  assert.deepEqual(asked[1], [{ address: wallet(4), timestampMs: ROWS[3]!.timestampMs }]);
  const card = await waitFor(() => dom.document.querySelector('ul[aria-label="Traders"]'), "the card", 2_000);
  await waitFor(() => /@kato/.test(card!.textContent ?? ""), "the second trader's name", 2_000);
});

// Fails if a mark, its label or its card says what the viewer traded while they hide their balances.
test("hidden balances hide the viewer's own amounts on the chart, and nobody else's", async (t) => {
  t.after(() => act(async () => setShellPref("amountsHidden", false)));
  const { show, marks } = openChart(t);
  await show([row(1, 1, 4), row(2, 1, 4, 200), row(3, 2, 22)], { own: wallet(1) });
  await waitFor(() => marks().length === 2, "the marks", 3_000);
  const labels = () => marks().map((mark) => /\$\d+/.exec(mark.getAttribute("aria-label")!)?.[0]).toSorted();
  assert.deepEqual(labels(), ["$500", "$700"]);
  await act(async () => setShellPref("amountsHidden", true));
  assert.deepEqual(labels(), ["$500", undefined]);
  await act(async () => marks().find((mark) => mark.hasAttribute("data-own"))!.click());
  const card = await waitFor(() => dom.document.querySelector('ol[aria-label="Trades"]'), "the card", 2_000);
  const words = card!.parentElement!.textContent!;
  assert.match(words, /••••/);
  assert.doesNotMatch(words, /\$[257]00/);
  assert.doesNotMatch(words, /\d SUI/, "nor in the coin paid");
  await show([row(1, 1, 4), row(3, 2, 22)], { own: null });
  assert.deepEqual(labels(), [undefined, undefined], "nor anybody's while the account is not read: it may be theirs");
});

test("no read while the chart pans, and one when it rests", async (t) => {
  const { asked, show, pass, marks, chart } = openChart(t);
  await show(ROWS);
  await waitFor(() => marks().length === 5, "the marks", 3_000);
  // A step that a busy machine held up for the whole rest is a rest.
  let rested = false, last = performance.now();
  for (let step = 0; step < 12; step++) {
    await act(async () => chart().scrollByDistance(step % 2 ? 9 : 14));
    rested ||= performance.now() - last > 250;
    last = performance.now();
    await pass(60);
  }
  assert.ok(rested || asked.length === 0, "nothing asked on the way");
  await waitFor(() => asked.length > 0, "the read at rest", 2_000);
  await pass(500);
  if (!rested) assert.equal(asked.length, 1);
});

test("a trade of the last minute asks for nobody until it is older", async (t) => {
  const { asked, show, pass, marks } = openChart(t);
  let now = ROWS[5]!.timestampMs + 30_000;
  t.mock.method(Date, "now", () => now);
  await show([row(1, 1, 4), row(6, 5, 40)]);
  await waitFor(() => asked.length === 1, "the older trade's ask", 3_000);
  assert.deepEqual([marks().length, asked[0]!.map(({ address }) => address)], [2, [wallet(1)]]);
  now += 60_000;
  await show([row(1, 1, 4), row(2, 1, 13), row(6, 5, 40)]);
  await waitFor(() => asked.length === 2, "the ask once it is a minute old", 3_000);
  await pass(50);
  assert.deepEqual(asked[1]!.map(({ address }) => address), [wallet(5)]);
});

test("a card that only opens on the way asks for nobody, and one with many traders asks for no more than twenty", async (t) => {
  const { asked, show, marks } = openChart(t);
  // Drawing thirty rows takes longer here than the rest itself, so the rests end when the test says so.
  const later = setTimeout, drop = clearTimeout, rests = new Map<unknown, () => void>();
  t.mock.method(globalThis, "setTimeout", (run: () => void, ms?: number) => {
    const id = later(ms === 300 ? () => {} : run, ms === 300 ? 0 : ms);
    if (ms === 300) rests.set(id, run);
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", (id?: number) => { rests.delete(id); drop(id); });
  const rest = () => act(async () => { const due = [...rests.values()]; rests.clear(); for (const run of due) run(); });
  const card = () => dom.document.querySelector('ul[aria-label="Traders"]');
  await show(Array.from({ length: 30 }, (_, index) => row(100 + index, 40 + index, 22, 400 - index)));
  await waitFor(() => marks().length === 1, "the mark", 5_000);
  await rest();
  await waitFor(() => asked.length === 1, "the face's ask", 5_000);
  await act(async () => marks()[0]!.click());
  await waitFor(card, "the card", 5_000);
  await act(async () => dom.document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })));
  await waitFor(() => !card(), "the card to close", 5_000);
  await rest();
  assert.equal(asked.length, 1, "closed again before it rested");
  await act(async () => marks()[0]!.click());
  await waitFor(card, "the card again", 5_000);
  await rest();
  await waitFor(() => asked.length === 2, "the open card's ask", 5_000);
  assert.deepEqual(asked.map((one) => one.length), [1, 19], "twenty at most, one of them known by now");
});

test("a read that failed is not sent again as the chart moves", async (t) => {
  const { asked, show, pass, marks } = openChart(t, () => new Response(null, { status: 503 }));
  await show(ROWS);
  await waitFor(() => asked.length === 1, "the first ask", 3_000);
  await show([...ROWS, row(8, 8, 45)]);
  await waitFor(() => marks().length === 6, "the new mark", 3_000);
  await pass(700);
  assert.equal(asked.length, 1);
});

test("with the marks off nobody is asked for", async (t) => {
  const { asked, show, pass, marks, chart } = openChart(t);
  await show(ROWS, { traders: false });
  assert.ok(chart(), "the chart itself is there");
  await pass(900);
  assert.deepEqual([marks().length, asked.length], [0, 0]);
});

test("with only Following on, one read names the twenty newest trades by the followed, and a mark waits for its own name", async (t) => {
  const linkedLate = wallet(211);
  // Everyone is named, but this wallet only from its newer trade on.
  const { asked, show, pass, marks, says } = openChart(t, (traders) => Response.json(Object.fromEntries(traders.map(({ address, timestampMs }) =>
    [`${address}:${timestampMs}`, address === linkedLate && timestampMs < START + 20 * HOUR ? null : { callsign: `p${parseInt(address, 16)}`, avatarUrl: null }]))));
  const people = Array.from({ length: 12 }, (_, index) => index);
  const rows = people.flatMap((index) => [row(300 + index, 200 + index, 3 + index, 400), row(400 + index, 200 + index, 30 + index, 400)]);
  await show([...rows, row(500, 99, 25, 900)], { traders: false, follows: people.map((index) => wallet(200 + index)) });
  await waitFor(() => marks().length > 0, "the followed people's marks", 3_000);
  assert.deepEqual([asked.length, asked[0]!.length, new Set(asked[0]!.map(({ address }) => address)).size], [1, 20, 12]);
  assert.ok(!asked[0]!.some(({ address }) => address === wallet(99)), "nobody asks about a stranger");
  assert.ok(asked[0]!.every(({ timestampMs }) => timestampMs >= START + 7 * HOUR), "not the four trades from longest ago");
  assert.ok(says().every((name) => /@p2(0[0-9]|1[01])$/.test(name ?? "")), says().join());
  assert.equal(marks().filter((mark) => mark.getAttribute("aria-label")!.endsWith("@p211")).length, 1, "the trade before the wallet was linked shows nobody");
  await pass(700);
  assert.equal(asked.length, 1, "the marks have their faces already");
});

test("a name taken back leaves an open card at once, with the word that the viewer follows them", async (t) => {
  const { client, show, marks } = openChart(t);
  const rows = [row(1, 1, 22, 500), row(2, 2, 22, 400)];
  await show(rows, { follows: [wallet(1)] });
  await waitFor(() => marks()[0]?.dataset.traders === "2" && /@mika/.test(marks()[0]!.getAttribute("aria-label")!), "the named mark", 3_000);
  await act(async () => marks()[0]!.click());
  const card = await waitFor(() => dom.document.querySelector('ul[aria-label="Traders"]'), "the card", 2_000);
  assert.match(card!.textContent!, /@mika.*Following/);
  await act(async () => { client.setQueryData([TRADER_PROFILES_QUERY, "a later read"], { [`${wallet(1)}:${rows[0]!.timestampMs}`]: null }, { updatedAt: Date.now() + 1_000 }); });
  await waitFor(() => !/@mika|Following/.test(card!.textContent!), "the name to go", 2_000);
  assert.equal(card!.children.length, 2, "both rows stay");
});

test("the card of a single trader does not say Following beside a bare wallet", async (t) => {
  const { client, show, marks } = openChart(t);
  const rows = [row(1, 1, 22, 500)];
  await show(rows, { traders: false, follows: [wallet(1)] });
  await waitFor(() => /@mika/.test(marks()[0]?.getAttribute("aria-label") ?? ""), "the named mark", 3_000);
  await act(async () => marks()[0]!.click());
  const card = await waitFor(() => dom.document.querySelector('[role="dialog"]'), "the card", 2_000);
  assert.match(card!.textContent!, /mika.*Following/);
  await act(async () => { client.setQueryData([TRADER_PROFILES_QUERY, "a later read"], { [`${wallet(1)}:${rows[0]!.timestampMs}`]: null }, { updatedAt: Date.now() + 1_000 }); });
  await waitFor(() => !/mika|Following/.test(dom.document.querySelector('[role="dialog"]')?.textContent ?? ""), "the name to go", 2_000);
});

// Fails if a face keeps the name another reader was told: those two may have blocked each other.
test("a new reader starts with no names, and every face in view is asked for again", async (t) => {
  const server: { hold?: Promise<void> } = {};
  const blocked = (traders: Asked) => names(traders.filter(({ address }) => address !== wallet(1)));
  const { client, asked, show, says } = openChart(t, async (traders) => {
    if (!server.hold) return names(traders);
    await server.hold;
    const known = await blocked(traders).json() as Record<string, unknown>;
    return Response.json({ ...Object.fromEntries(traders.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, null])), ...known });
  });
  setPageReader(client, null);
  t.after(() => setPageReader(client, null));
  await show(ROWS);
  await waitFor(() => says()[0] === "@mika", "the first reader's names", 3_000);
  const answer = Promise.withResolvers<void>();
  server.hold = answer.promise;
  await act(async () => setPageReader(client, "did:privy:other", async () => "other"));
  await waitFor(() => says().every((name) => !name!.includes("@")), "every name to go before the next answer", 2_000);
  await waitFor(() => asked.length === 2, "the same faces asked for again", 3_000);
  assert.deepEqual(asked[1], asked[0]);
  answer.resolve();
  await waitFor(() => says()[2] === "led by @rui", "the names this reader may know", 3_000);
  assert.equal(says()[0], "0x0000…0001");
});

test("a server that refuses every read leaves the icons, and rests", async (t) => {
  const { asked, show, pass, marks, says } = openChart(t, () => Response.json({ error: { code: "invalid_parameter" } }, { status: 400 }));
  await show([...ROWS, row(8, 8, 45)]);
  await waitFor(() => asked.length === 3, "the ask, then the same in fours", 3_000);
  await pass(50);
  assert.equal(marks().length, 6);
  assert.ok(says().every((name) => name!.includes("0x")));
  await show([...ROWS, row(8, 8, 45), row(9, 9, 36)]);
  await pass(700);
  await show([row(10, 10, 10)], { coin: "b" });
  await pass(900);
  assert.deepEqual(asked.map((one) => one.length), [5, 4, 1]);
});

test("names that come after the reader went to another coin change nothing there", async (t) => {
  let finish: (response: Response) => void = () => {};
  const held: Asked[] = [];
  const { asked, show, marks, says } = openChart(t, (traders) => held.length ? names(traders) : (held.push(traders), new Promise<Response>((done) => { finish = done; })));
  await show(ROWS);
  await waitFor(() => asked.length === 1, "the first coin's ask", 3_000);
  await show([row(20, 3, 20), row(21, 2, 30)].map((one) => ({ ...one, timestampMs: one.timestampMs - 1 })), { coin: "b" });
  await waitFor(() => marks().length === 2, "the second coin's marks", 3_000);
  await act(async () => finish(names(held[0]!)));
  assert.equal(says().length, 2, "the second coin keeps its own marks");
  await waitFor(() => says()[0] === "@rui", "the second coin's own answer", 3_000);
  assert.deepEqual(says(), ["@rui", "0x0000…0002"]);
  assert.deepEqual(asked[1]!.map(({ address }) => address), [wallet(3)], "the wallet without a name is known from the first coin");
});

test("a card says Profile for a named trader and Wallet for the others, each address once, and tags before times", async (t) => {
  const { show, marks, says } = openChart(t);
  const whale = { labels: ["whale"] } as unknown as Partial<ActivityRow>;
  await show([{ ...ROWS[2]!, ...whale }, { ...row(30, 2, 22, 300), ...whale }, { ...row(31, 2, 23, 150), ...whale }]);
  await waitFor(() => says()[0] === "led by @rui", "the face's name", 3_000);
  await act(async () => marks()[0]!.click());
  const list = await waitFor(() => dom.document.querySelector('ul[aria-label="Traders"]'), "the card", 2_000);
  const [named, unnamed] = [...list!.querySelectorAll(":scope > li")];
  const pageOf = (item: Element) => item.querySelector('a[href^="/wallet/"]')!.textContent;
  assert.deepEqual([pageOf(named!), pageOf(unnamed!)], ["Profile", "Wallet"]);
  assert.equal(unnamed!.textContent!.match(/0x0000/g)?.length, 1);
  assert.ok(unnamed!.querySelector(".k-av")!.compareDocumentPosition(unnamed!.querySelector("button")!) & 4, "a wallet without a name starts with its ball");
  assert.equal(named!.querySelector(".k-av"), null, "a named trader with their own face");
  assert.doesNotMatch(unnamed!.textContent!, /Wallet 0x/);
  for (const item of [named!, unnamed!]) {
    const tag = [...item.querySelectorAll("span")].find((one) => one.textContent === "Whale")!;
    for (const time of item.querySelectorAll("time")) assert.ok(tag.compareDocumentPosition(time) & 4, "the tag stands before every time");
  }
});

for (const input of ["wheel", "drag"]) test(`a trader mark passes a ${input} to the plot but keeps its clicks`, async t => {
  const { show, marks, chart } = openChart(t);
  await show(ROWS);
  await waitFor(() => marks().length === 5, "the marks", 3_000);
  const mark = marks()[2]!;
  const x = () => (chart().convertToPixel({ dataIndex: 22 }, { paneId: "candle_pane" }) as { x: number }).x;
  const start = x();
  const mouse = (type: string, dx: number) => mark.dispatchEvent(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: start + dx, clientY: 100, button: 0, buttons: type === "mousedown" || type === "mousemove" ? 1 : 0, detail: 1,
  }));
  const wheel = (node: Element, init: WheelEventInit) =>
    node.dispatchEvent(new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, ...init }));
  if (input === "wheel") {
    await act(async () => {
      assert.equal(wheel(mark, { deltaY: -40 }), false);
      assert.notEqual(x(), start);
      assert.equal(wheel(mark, { deltaY: 40 }), false);
      assert.equal(wheel(mark, { deltaX: -16 }), false);
    });
    assert.equal(x(), start + 16);
  } else {
    await act(async () => {
      mouse("mousedown", 0);
      mouse("mousemove", 4);
      assert.equal(x(), start);
      mouse("mousemove", 5);
      mouse("mouseup", 5);
      mouse("click", 5);
    });
    assert.equal(x(), start + 5);
    assert.equal(mark.getAttribute("aria-expanded"), "false");
  }
  const placed = x();
  await act(async () => { mark.click(); });
  const card = await waitFor(() => document.querySelector('ul[aria-label="Traders"]'), "the card", 2_000);
  assert.equal(wheel(card!, { ctrlKey: true, deltaY: -120 }), true);
  await act(async () => { mark.click(); mouse("dblclick", 0); });
  assert.equal(x(), placed);
});

// Last: from the refusal on, this module asks in fours, as the tab does.
test("a server that names four at a time names everyone, and is asked for more only once", async (t) => {
  let broken = false;
  const { asked, show, marks, says } = openChart(t, (traders) => traders.length > 4 ? Response.json({ error: { code: "invalid_parameter" } }, { status: 400 })
    : broken && traders.length === 1 ? new Response(null, { status: 503 }) : names(traders));
  await show([...ROWS, row(8, 8, 45)]);
  await waitFor(() => says().includes("@mika"), "the names", 3_000);
  await waitFor(() => asked.length === 3, "the last group", 3_000);
  assert.deepEqual(asked.map((one) => one.length), [5, 4, 1]);
  broken = true;
  NAMED.set(wallet(10), "vera");
  t.after(() => NAMED.delete(wallet(10)));
  await show([10, 11, 12, 13, 14].map((trader, index) => row(20 + trader, trader, 5 + index * 9)), { coin: "b" });
  await waitFor(() => asked.length === 5 && marks().length === 5, "the next coin's asks", 3_000);
  assert.deepEqual(asked.slice(3).map((one) => one.length), [4, 1]);
  await waitFor(() => says().includes("@vera"), "the names of the read that answered", 3_000);
});
