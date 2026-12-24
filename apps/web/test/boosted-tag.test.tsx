import assert from "node:assert/strict";
import test from "node:test";

import type { Page } from "playwright-core";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

const LONG = "SUPERCALIFRAGILISTIC";
const NOW = Date.UTC(2099, 0, 1);
const noop = () => {};

/** Every place a boosted coin is shown, on Home's own parts. */
async function loadPlaces() {
  const [paid, rows, phoneCoins, card, cardCoins, table, tableRows, strip, trending, query, home, density] = await Promise.all([
    import("../src/components/blast-ui/blocks/home/PaidMark.tsx"),
    import("../src/components/blast-ui/blocks/home/phone/PhoneCoinRow.tsx"),
    import("../src/components/blast-ui/blocks/home/phone/example-phone-coins.ts"),
    import("../src/components/blast-ui/blocks/home/desktop/DesktopCoinCard.tsx"),
    import("../src/components/blast-ui/blocks/home/desktop/example-coins.ts"),
    import("../src/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx"),
    import("../src/components/blast-ui/blocks/home/desktop/example-trending-data.ts"),
    import("../src/components/social/app-home/HomeRankings.tsx"),
    import("../src/components/social/app-home/use-trending-page.ts"),
    import("@tanstack/react-query"),
    import("@blast/core/modules/social/contracts/home.ts"),
    import("../src/components/social/app-home/AppHomeScreen.module.css"),
  ]);
  return { ...paid, ...rows, ...phoneCoins, ...card, ...cardCoins, ...table, ...tableRows, ...strip, ...trending, ...query, ...home, density: density.default };
}
type Places = Awaited<ReturnType<typeof loadPlaces>>;

/** Boosts every coin it holds, or none. */
function Boosts({ places: { PaidTrending }, on, keys, children }: Readonly<{ places: Places; on: boolean; keys: readonly string[]; children: ReactNode }>) {
  return <PaidTrending nowMs={NOW} until={new Map(on ? keys.map((key) => [key, NOW + 3_600_000] as const) : [])}>{children}</PaidTrending>;
}

const buy = { amount: "2", coin: "SUI" as const, enough: true, signs: true };

function phoneRows(places: Places, on: boolean, focus: boolean) {
  const { BOARD_NEW, BOARD_GRADUATED, BOARD_TRENDING, BUSY_ACTIVITY, HEAVY_ACTIVITY, FIRST_BUY_ACTIVITY, PhoneCoinRow, density } = places;
  const { spark } = BOARD_TRENDING[0]!.coin;
  const coins = [
    { ...BOARD_NEW[0]!, activity: BUSY_ACTIVITY, holders: 43, spark },
    { ...BOARD_NEW[4]!, symbol: "ELEVENCHARS", activity: HEAVY_ACTIVITY, spark, hot: true },
    { ...BOARD_NEW[2]!, activity: FIRST_BUY_ACTIVITY },
    { ...BOARD_GRADUATED[0]!, activity: BUSY_ACTIVITY, holders: 310, spark },
    { ...BOARD_GRADUATED[1]!, symbol: LONG, activity: HEAVY_ACTIVITY, spark },
    { ...BOARD_NEW[5]!, symbol: LONG, activity: HEAVY_ACTIVITY, holders: 18_412, spark },
  ].map((coin, at) => ({ ...coin, key: `phone-${at}`, address: `0x${at + 1}` }));
  return <Boosts keys={coins.map(({ key }) => key)} on={on} places={places}>
    <div className={density.history} data-density={focus ? "focus" : "standard"}><div data-phone-home="">
      {coins.map((coin, at) => <PhoneCoinRow coin={coin} key={coin.key} lane={coin.kind === "graduated" ? "graduated" : "new"}
        onQuickBuy={noop} quickBuy={buy} quickSell={at % 2 ? { held: true, onSell: noop } : undefined} trending={{ rank: at + 2, blast: true }} />)}
    </div></div>
  </Boosts>;
}

function cards(places: Places, on: boolean) {
  const { DesktopCoinCard, DesktopCoinGrid, PICTURE_CARD_STATES, PICTURE_CARD_HELD, QUICK_BUY_2_SUI } = places;
  const coins = [false, true].flatMap((hot) => PICTURE_CARD_STATES.map((coin) => ({ ...coin, hot, verified: true, key: `${coin.key}-${hot}` })));
  return <Boosts keys={coins.map(({ key }) => key)} on={on} places={places}><DesktopCoinGrid label="Trending">
    {coins.map((coin) => <DesktopCoinCard coin={coin} key={coin.key} onQuickBuy={noop} quickBuy={QUICK_BUY_2_SUI}
      quickSell={PICTURE_CARD_HELD.has(coin.symbol) ? { held: true, onSell: noop } : undefined} />)}
  </DesktopCoinGrid></Boosts>;
}

function table(places: Places, on: boolean) {
  const { BOARD_TRENDING, DesktopTrending } = places;
  const makers = ["@frogdad", null, "@averyveryverylongcreatorhandle2026", "@jo", null, "@bagqueen"];
  const rows = BOARD_TRENDING.slice(0, 6).map((row, at) => ({
    ...row,
    ...(at === 3 ? { sub: `${LONG} · 1d` } : {}),
    coin: { ...row.coin, holders: 1184, ...(makers[at] ? { creator: { name: makers[at], avatar: null } } : {}) },
  }));
  return <Boosts keys={rows.map(({ coin }) => coin.key)} on={on} places={places}><div className="tr">
    <DesktopTrending label="Trending" liquidity onQuickBuy={noop} onSort={noop} other="1h" rows={rows} sort={null} timeframe="24h" />
  </div></Boosts>;
}

function strip(places: Places, on: boolean) {
  const { HOME_PAGE_DEFAULT, HomeStrip, QueryClient, QueryClientProvider, trendingPageOptions } = places;
  const client = new QueryClient();
  const coins = ["BLUB", "HIPPO", LONG, "W", "ELEVENCHARS"].map((symbol, at) => ({
    coin_type: `0x${at + 10}::c::${symbol}`, presale_id: null, launch_id: null, symbol, name: symbol, decimals: 9, icon_url: null,
    venue: "cetus", lifecycle: "migrated", tradable: true, curve: null, sale: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
    price_usd: "0.001", price_as_of_ms: NOW, change_24h_bps: [160, 123_400, -640, 90, 77_700][at], holders: null, holders_as_of_ms: null, launched_ms: null, spark: [],
    dex_volume: { usd: String(11_000 * 40 ** at), usd_complete: true }, dex_swaps: { scope: "cetus_bluefin", count: 184_120, market_checkpoint: 1, to_ms: NOW },
    activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, latest_ms: null, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
    ...(on ? { promoted_until_ms: NOW + 3_600_000 } : {}),
  }));
  client.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, {
    coins, total: coins.length, page: 1, pages: 1, next_cursor: null, clock_ms: NOW, window: "24h", as_of: { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 },
  } as never);
  return <QueryClientProvider client={client}><HomeStrip live={false} nowMs={NOW} trading={false} /></QueryClientProvider>;
}

/** Everything a person can read or press, the tag apart, in document order. Clipped and hidden parts carry no place. */
function readPlaces() {
  const clip = (node: Element, box: DOMRect) => {
    let { left, right, top, bottom } = box;
    for (let at: Element | null = node; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.visibility === "hidden" || style.opacity === "0") return null;
      if (style.overflow === "visible") continue;
      const edge = at.getBoundingClientRect();
      left = Math.max(left, edge.left); right = Math.min(right, edge.right);
      top = Math.max(top, edge.top); bottom = Math.min(bottom, edge.bottom);
    }
    return right - left > 1 && bottom - top > 3 ? { left, right, top, bottom } : null;
  };
  // A name that runs on may break onto a hidden second line: its first line is where it stands.
  const words = (node: Node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getClientRects()[0] ?? range.getBoundingClientRect(); };
  const isTag = (node: Element) => Boolean(node.closest('[aria-label="Boosted"]'));
  const tags = [...document.querySelectorAll('[aria-label="Boosted"]')].map((node) => ({ seen: clip(node, words(node)), whole: words(node).width }));
  const parts: { what: string; seen: ReturnType<typeof clip>; start: { x: number; y: number } }[] = [];
  const walk = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const element = node instanceof Element ? node : null;
    const holder = element ?? node.parentElement!;
    const text = node.textContent!.trim();
    if (isTag(holder) || holder.closest(".vh, .k-roll, noscript, style")) continue;
    if (element ? !element.matches("svg, img, button") : !text) continue;
    const box = element?.getBoundingClientRect() ?? words(node);
    parts.push({ what: element ? element.getAttribute("aria-label") ?? element.tagName : text, seen: clip(holder, box), start: { x: box.left, y: box.top + box.height / 2 } });
  }
  return { tags, parts, words: parts.filter(({ what, seen }) => seen && !/^(svg|img)$/i.test(what)) };
}

async function assertTagKeepsItsPlace(page: Page, css: string, plain: string, boosted: string, where: string) {
  await showMarkup(page, plain, css);
  const before = await page.evaluate(readPlaces);
  await showMarkup(page, boosted, css);
  const after = await page.evaluate(readPlaces);
  assert.equal(before.tags.length, 0);
  assert.ok(after.tags.length > 2, `${where}: the coins carry the tag`);
  assert.equal(after.parts.length, before.parts.length, `${where}: a boost adds only its tag`);
  const moved = after.parts.flatMap((part, at) => {
    const was = before.parts[at]!;
    const by = [part.start.x - was.start.x, part.start.y - was.start.y] as const;
    return was.seen && part.seen && by.some((step) => Math.abs(step) > .6) ? [`${part.what} ${by.map((step) => step.toFixed(1)).join(",")}`] : [];
  });
  assert.deepEqual(moved, [], `${where}: nothing moves when a boost begins or ends`);
  for (const { seen, whole } of after.tags) {
    if (!seen) continue;
    assert.ok(seen.right - seen.left >= whole - 1, `${where}: the tag is never cut`);
    const under = after.words.filter(({ seen: box }) => box && Math.min(box.right, seen.right) - Math.max(box.left, seen.left) > 1
      && Math.min(box.bottom, seen.bottom) - Math.max(box.top, seen.top) > 5);
    assert.deepEqual(under.map(({ what }) => what), [], `${where}: the tag covers no words`);
  }
}

test("the Boosted tag has its own place: no words under it, and nothing moves when a boost begins or ends", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const phone = await browser.newPage({ isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const desktop = await browser.newPage({ reducedMotion: "reduce" });
  for (const page of [phone, desktop]) await page.route("**/*", route => route.abort());
  const cases: readonly (readonly [string, Page, readonly number[], (places: Places, on: boolean) => ReactNode])[] = [
    ["phone rows", phone, [320, 390], (places, on) => phoneRows(places, on, false)],
    ["Focus phone rows", phone, [320, 390], (places, on) => phoneRows(places, on, true)],
    ["phone strip", phone, [320, 390], strip],
    ["strip", desktop, [768, 1440], strip],
    ["cards", desktop, [768, 1440], cards],
    ["table", desktop, [780, 860, 940, 1100, 1400], table],
  ];
  const { parts, styles } = await withStyles(loadPlaces);
  for (const [name, page, widths, draw] of cases) {
    const [plain, boosted] = [false, true].map((on) => renderToStaticMarkup(draw(parts, on)));
    for (const [order, css] of cssOrders(styles).entries()) for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await assertTagKeepsItsPlace(page, css, plain!, boosted!, `${name} at ${width}px, order ${order + 1}`);
    }
  }
});
