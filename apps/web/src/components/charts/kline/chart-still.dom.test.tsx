import assert from "node:assert/strict";
import test from "node:test";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { FIXTURE_NOW } from "../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import type { MinTradeSize } from "./marker-filter.ts";
import type { PersonTrade } from "./people-bubbles.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("./KLineCoinChart.tsx");
const { ChartPeopleTrades } = await import("./chart-people-trades.ts");
const { ShowFollowedTrades, ShowOwnTrades } = await import("./chart-coin.ts");
const { MinTrade } = await import("./marker-filter.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");

const HOUR = 3_600_000;
const START = Math.floor(FIXTURE_NOW / HOUR) * HOUR - 47 * HOUR;
const wallet = (index: number) => `0x${index.toString(16).padStart(64, "0")}`;
const FRIEND = wallet(7), ME = wallet(99);
const candles = Array.from({ length: 48 }, (_, bar) => {
  const middle = 100 + 30 * Math.sin(bar / 6);
  return { bucketStart: START + bar * HOUR, open: String(middle), high: String(middle + 4), low: String(middle - 4), close: String(middle + 1), volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 1, trades: 2 };
});
const SOURCES: DrawnSeries[] = [{ source: "venue", page: { poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "1h", migration: null, candles } }];
const trade = (index: number, extra: Partial<PersonTrade> = {}): PersonTrade => ({
  id: `${index}:0:0:0`, address: wallet(index % 25), timestampMs: START + (index % 48) * HOUR + 60_000 + index, side: index % 2 ? "sell" : "buy", usd: 20 + (index * 37) % 2_400, labels: [], ...extra,
} as PersonTrade);
const TRADES = [...Array.from({ length: 160 }, (_, index) => trade(index)), trade(500, { address: ME, usd: 3 }), trade(501, { usd: null })];

type Layers = Readonly<{ traders?: boolean; following?: boolean; own?: boolean; min?: MinTradeSize; trades?: readonly PersonTrade[] }>;

for (const [frame, width, height] of [["desktop", 1_000, 460], ["phone", 390, 340]] as const) {
  test(`${frame}: marks, their cards, every switch and a new trade leave each candle where it was`, async (t) => {
    const { window, document } = dom;
    t.mock.method(Date, "now", () => FIXTURE_NOW);
    for (const [side, size] of [["clientWidth", width], ["offsetWidth", width], ["clientHeight", height], ["offsetHeight", height]] as const) {
      t.mock.getter(window.HTMLElement.prototype, side, () => size);
    }
    if (frame === "phone") {
      const original = window.matchMedia;
      t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query.includes("760px") || query.includes("coarse") }));
    }
    const client = createTestQueryClient();
    client.setQueryData(queryKeys.me.followingWallets("viewer"), { wallets: [FRIEND], people: [] });
    const container = document.body.appendChild(document.createElement("div"));
    container.setAttribute("data-blast-ui", "");
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
    const account = { account_id: "viewer", callsign: "maralin", avatar_url: null, wallets: [{ address: ME }] } as never;
    const show = async ({ traders = true, following = true, own = true, min = 100, trades = TRADES }: Layers) => {
      await act(async () => root.render(withQueryClient(client,
        <SocialViewerProvider signedIn sessionIdentity="did:viewer" callsign="maralin" accountId="viewer" getAccessToken={async () => "token"}>
          <SocialAccountContext value={{ status: "ready", account, refresh() {} }}>
            <MinTrade value={{ value: min, set() {} }}><ShowOwnTrades value={own}><ShowFollowedTrades value={following}><ChartPeopleTrades value={trades}>
              <KLineCoinChart sources={SOURCES} interval="1h" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders={traders} />
            </ChartPeopleTrades></ShowFollowedTrades></ShowOwnTrades></MinTrade>
          </SocialAccountContext>
        </SocialViewerProvider>)));
      // The marks follow a frame after the chart has drawn.
      await act(async () => { for (let frame = 0; frame < 5; frame++) await new Promise((done) => window.requestAnimationFrame(done)); });
    };
    const marks = () => [...container.querySelectorAll<HTMLElement>("[data-traders]")];
    await show({});
    await waitFor(() => marks().length > 3, "the marks", 3_000);

    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    const bars = chart.getDataList();
    const highest = bars.reduce((best, bar) => bar.high > best.high ? bar : best);
    const measured = [bars[Math.max(0, chart.getVisibleRange().realFrom)]!, highest, bars.at(-1)!];
    const place = () => ({
      candles: measured.map((bar) => chart.convertToPixel([{ timestamp: bar.timestamp, value: bar.high }, { timestamp: bar.timestamp, value: bar.low }], { paneId: "candle_pane" })),
      visible: chart.getVisibleRange(), space: chart.getBarSpace(), pane: chart.getSize("candle_pane", "main"),
      scroll: [window.scrollX, window.scrollY],
    });
    const before = place();
    const still = (step: string) => assert.deepEqual(place(), before, step);

    // "At most about": 20 on a computer, 10 on a phone.
    assert.ok(marks().length <= (frame === "phone" ? 10 : 20), `${marks().length} marks`);
    assert.ok(marks().some((mark) => mark.hasAttribute("data-own")), "the viewer's $3 trade shows under any size");
    // Every sell over its candle and every buy under it, also beside the highest and the lowest price.
    const drawn = bars.map((bar) => {
      const [top, bottom] = chart.convertToPixel([{ timestamp: bar.timestamp, value: bar.high }, { timestamp: bar.timestamp, value: bar.low }], { paneId: "candle_pane" }) as { x: number; y: number }[];
      return { x: top!.x, top: top!.y, bottom: bottom!.y };
    });
    for (const mark of marks()) {
      const face = parseFloat(mark.style.width), x = parseFloat(mark.style.left) + face / 2, y = parseFloat(mark.style.top) + face / 2;
      const under = drawn.filter((bar) => Math.abs(bar.x - x) < face / 2);
      const clear = mark.dataset.side === "sell" ? under.every((bar) => y + face / 2 < bar.top) : under.every((bar) => y - face / 2 > bar.bottom);
      assert.ok(under.length > 0 && clear, `${mark.getAttribute("aria-label")} at ${x}, ${y}`);
    }
    const crowd = marks().find((mark) => Number(mark.dataset.traders) > 1)!;
    crowd.focus();
    still("a mark in focus");
    await act(async () => crowd.click());
    const card = await waitFor(() => document.querySelector('ul[aria-label="Traders"]')?.closest('[role="dialog"]'), "the card", 2_000);
    assert.equal(container.querySelector("[data-kline-chart]")!.contains(card), false, "the card lies over the page, not in the chart");
    still("a card open");
    await act(async () => crowd.click());
    still("the card closed");

    const steps: readonly (readonly [string, Layers, (() => void)?])[] = [
      ["only followed people and the viewer", { traders: false }, () => {
        assert.ok(marks().length > 0 && marks().every((mark) => mark.dataset.traders === "1"), "one person followed, and the viewer");
      }],
      ["no mark at all", { traders: false, following: false, own: false }, () => assert.equal(marks().length, 0)],
      ["every size", { min: 0 }],
      ["only the biggest", { min: 500 }],
      ["back to the first size", {}],
      ["a trade arrives", { trades: [...TRADES, trade(600, { usd: 5_000, timestampMs: START + 47 * HOUR + 120_000 })] }],
    ];
    for (const [step, layers, check] of steps) {
      await show(layers);
      check?.();
      still(step);
    }

    chart.scrollByDistance(1);
    assert.notDeepEqual(place(), before, "one px of movement would have failed every check above");
  });
}

test("an unnamed trader wears the face of the wallet their card names", async (t) => {
  const { window, document } = dom;
  t.mock.method(Date, "now", () => FIXTURE_NOW);
  for (const [side, size] of [["clientWidth", 1_000], ["offsetWidth", 1_000], ["clientHeight", 460], ["offsetHeight", 460]] as const) t.mock.getter(window.HTMLElement.prototype, side, () => size);
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const trades = [trade(5, { usd: 900 }), trade(30, { usd: 900, anonymous: true, labels: ["deployer"] })];
  await act(async () => root.render(withQueryClient(client, <ChartPeopleTrades value={trades}>
    <KLineCoinChart sources={SOURCES} interval="1h" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders />
  </ChartPeopleTrades>)));
  const marks = () => [...container.querySelectorAll<HTMLElement>("[data-traders]")];
  await waitFor(() => marks().length === 2, "both marks", 3_000);
  for (const [index, mark] of [[5, marks().find((one) => !one.dataset.launcher)!], [30, marks().find((one) => one.dataset.launcher)!]] as const) {
    assert.ok(mark.querySelector(".k-av[aria-hidden]"), "the wallet's own ball");
    await act(async () => { mark.focus(); mark.click(); });
    const card = await waitFor(() => document.querySelector('[role="dialog"]'), "its card", 2_000);
    assert.ok(card!.querySelector(`a[href$="/account/${wallet(index % 25)}"]`), "which shows the address already");
    await act(async () => mark.click());
    await waitFor(() => !document.querySelector('[role="dialog"]'), "the card to close", 2_000);
  }
});

test("a trade that lifts the newest candle moves the prices once, and its mark clears the candle from the start", async (t) => {
  const { window, document } = dom;
  t.mock.method(Date, "now", () => FIXTURE_NOW);
  for (const [side, size] of [["clientWidth", 1_000], ["offsetWidth", 1_000], ["clientHeight", 460], ["offsetHeight", 460]] as const) t.mock.getter(window.HTMLElement.prototype, side, () => size);
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const frames = () => act(async () => { for (let frame = 0; frame < 5; frame++) await new Promise((done) => window.requestAnimationFrame(done)); });
  const show = async (newest: Partial<(typeof candles)[number]>, trades: readonly PersonTrade[]) => {
    const page = { ...SOURCES[0]!.page, candles: [...candles.slice(0, -1), { ...candles.at(-1)!, ...newest }] };
    await act(async () => root.render(withQueryClient(client, <ChartPeopleTrades value={trades}>
      <KLineCoinChart sources={[{ ...SOURCES[0]!, page }] as DrawnSeries[]} interval="1h" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders />
    </ChartPeopleTrades>)));
    await frames();
  };
  await show({}, []);
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  const range = () => { const { from, to } = chart.getYAxes({ paneId: "candle_pane" })[0]!.getRange(); return [from, to]; };
  const before = range();
  const sale = trade(5, { usd: 900, side: "sell", timestampMs: START + 47 * HOUR + 120_000 });
  await show({ high: "200", close: "200", volumeQuote: 20n, sells: 2, trades: 3 }, [sale]);
  const mark = await waitFor(() => container.querySelector<HTMLElement>("[data-traders]"), "the sale's mark", 2_000);
  const place = () => ({ range: range(), left: mark!.style.left, top: mark!.style.top });
  const started = place();
  assert.ok(chart.getDataList().at(-1)!.high < 200, "the candle has only set off");
  assert.notDeepEqual(started.range, before);
  clock += 100;
  await frames();
  assert.deepEqual(place(), started, "midway");
  clock += 1_000;
  await frames();
  assert.equal(chart.getDataList().at(-1)!.high, 200);
  assert.deepEqual(place(), started, "arrived");
  const [top] = [chart.convertToPixel([{ value: 200 }], { paneId: "candle_pane" })].flat();
  assert.ok(parseFloat(started.top) + parseFloat(mark!.style.height || mark!.style.width) <= top!.y!, "the mark stands over the candle's high");
});
