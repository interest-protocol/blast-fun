import assert from "node:assert/strict";
import test from "node:test";

import type { Page } from "playwright-core";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

const LONG = "SUPERCALIFRAGILISTIC";
const NOW = Date.UTC(2099, 0, 1);
const noop = () => {};
/** Every table row as it looks under the pointer, with its trade buttons there. */
const POINTED = ".tr-r :has(> .k-qbuy) { opacity: 1 !important; pointer-events: auto !important; }";

/** Every place a boosted coin is shown, on Home's own parts. */
async function loadPlaces() {
  const [paid, rows, laneRows, column, phoneCard, phoneList, phoneCoins, card, cardCoins, table, tableRows, strip, trending, query, home, density] = await Promise.all([
    import("../src/components/blast-ui/blocks/home/PaidMark.tsx"),
    import("../src/components/blast-ui/blocks/home/phone/PhoneCoinRow.tsx"),
    import("../src/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx"),
    import("../src/components/blast-ui/blocks/home/desktop/DesktopLane.tsx"),
    import("../src/components/blast-ui/blocks/home/phone/PhoneCoinCard.tsx"),
    import("../src/components/blast-ui/blocks/home/phone/PhoneListCard.tsx"),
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
  return { ...paid, ...rows, ...laneRows, ...column, ...phoneCard, ...phoneList, ...phoneCoins, ...card, ...cardCoins, ...table, ...tableRows, ...strip, ...trending, ...query, ...home, density: density.default };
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
    { ...BOARD_NEW[0]!, activity: BUSY_ACTIVITY, holders: 43, spark, verified: true, progress: 82 },
    { ...BOARD_NEW[4]!, symbol: "ELEVENCHARS", activity: HEAVY_ACTIVITY, spark, hot: true, verified: true, progress: 64 },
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

function phoneCards(places: Places, on: boolean) {
  const { BOARD_NEW, BOARD_GRADUATED, BOARD_TRENDING, BUSY_ACTIVITY, PhoneCoinCard, PhoneListCard } = places;
  const { spark } = BOARD_TRENDING[0]!.coin;
  const coins = [BOARD_NEW[0]!, BOARD_NEW[4]!, BOARD_GRADUATED[0]!, BOARD_GRADUATED[1]!]
    .map((coin, at) => ({ ...coin, key: `card-${at}`, address: `0x${at + 1}`, activity: BUSY_ACTIVITY, holders: 310, hot: at % 2 === 0, verified: true, spark }));
  return <Boosts keys={coins.map(({ key }) => key)} on={on} places={places}><div data-phone-home=""><PhoneListCard heading="Launches" view="grid" pages={[{ key: "new", label: "New",
    rows: coins.map((coin, at) => <PhoneCoinCard coin={coin} expanded key={coin.key} onQuickBuy={noop} quickBuy={buy} quickSell={at % 2 ? { held: true, onSell: noop } : undefined} />) }]} /></div></Boosts>;
}

function cards(places: Places, on: boolean) {
  const { DesktopCoinCard, DesktopCoinGrid, PICTURE_CARD_STATES, PICTURE_CARD_HELD, QUICK_BUY_2_SUI } = places;
  const held = PICTURE_CARD_STATES.filter(({ symbol }) => PICTURE_CARD_HELD.has(symbol)).slice(0, 2);
  const coins = [false, true].flatMap((hot) => [...held, ...PICTURE_CARD_STATES.slice(0, 3)].map((coin) => ({ ...coin, hot, verified: true, key: `${coin.key}-${hot}` }))).filter((coin, at, all) => all.findIndex(({ key }) => key === coin.key) === at);
  return <Boosts keys={coins.map(({ key }) => key)} on={on} places={places}><div data-desktop-home=""><DesktopCoinGrid label="Trending">
    {coins.map((coin, at) => <DesktopCoinCard coin={coin} key={coin.key} onQuickBuy={noop} quickBuy={{ ...QUICK_BUY_2_SUI, amount: at % 2 ? "2" : "1250" }}
      quickSell={PICTURE_CARD_HELD.has(coin.symbol) ? { held: true, onSell: noop } : undefined} />)}
  </DesktopCoinGrid></div></Boosts>;
}

/** Launches as it stands on the desktop, a narrow and a wide column: the same coins, each held and not held. */
function lanes(places: Places, on: boolean) {
  const { BOARD_TRENDING, BUSY_ACTIVITY, HEAVY_ACTIVITY, DesktopCoinRow, DesktopLane, EDGE_COINS, GRADUATED_LANE, GRADUATING_LANE, NEW_LANE, QUICK_BUY_2_SUI, density } = places;
  const { spark } = BOARD_TRENDING[0]!.coin;
  const coins = [NEW_LANE[0]!, NEW_LANE[1]!, EDGE_COINS[2]!, GRADUATING_LANE[0]!, GRADUATED_LANE[0]!].flatMap((coin) => [false, true].map((held) =>
    ({ held, coin: { ...coin, key: `${coin.key}-${held}`, address: `0x${coin.key}`, verified: true, spark, holders: 18_412, activity: held ? HEAVY_ACTIVITY : BUSY_ACTIVITY } })));
  return <Boosts keys={coins.map(({ coin }) => coin.key)} on={on} places={places}><div className={density.history} data-density="standard"><div data-desktop-home="" style={{ display: "flex", gap: 16 }}>
    {[320, 420].map((width) => <div key={width} style={{ flex: "none", width }}><DesktopLane empty="" filter={{}} lane="new" onFilterChange={noop} title="New">
      {coins.map(({ coin, held }) => <DesktopCoinRow coin={coin} key={coin.key} lane={coin.kind === "bonding" ? "new" : coin.kind === "graduated" ? "graduated" : "graduating"} onQuickBuy={noop}
        quickBuy={QUICK_BUY_2_SUI} quickSell={held ? { held: true, onSell: noop } : undefined} />)}
    </DesktopLane></div>)}
  </div></div></Boosts>;
}

function table(places: Places, on: boolean) {
  const { BOARD_TRENDING, DesktopTrending } = places;
  const makers = ["@frogdad", null, "@averyveryverylongcreatorhandle2026", "@jo", null, "@bagqueen"];
  const rows = [false, true].flatMap((held) => BOARD_TRENDING.slice(0, 6).map((row, at) => ({
    ...row,
    ...(at === 3 ? { sub: `${LONG} · 1d` } : {}),
    ...(held ? { quickSell: { held: true, onSell: noop } } : {}),
    coin: { ...row.coin, key: `${row.coin.key}-${held}`, holders: 1184, ...(makers[at] ? { creator: { name: makers[at], avatar: null } } : {}) },
  })));
  return <Boosts keys={rows.map(({ coin }) => coin.key)} on={on} places={places}><div className="tr" data-desktop-home="">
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

/** What a person sees and presses, the mark apart, in document order: the same list with and without the mark. */
function readPlaces(marked: [number, number][] | null) {
  // What hides or cuts each element: asked once, as every word on the page needs its whole line of parents.
  const edges = new Map<Element, { hidden: boolean; box: DOMRect | null }>();
  const edge = (at: Element) => {
    let known = edges.get(at);
    if (!known) {
      const { visibility, opacity, overflow } = getComputedStyle(at);
      known = { hidden: visibility === "hidden" || opacity === "0", box: overflow === "visible" ? null : at.getBoundingClientRect() };
      edges.set(at, known);
    }
    return known;
  };
  const clip = (node: Element, { left, right, top, bottom }: DOMRect) => {
    for (let at: Element | null = node; at; at = at.parentElement) {
      const { hidden, box } = edge(at);
      if (hidden) return null;
      if (!box) continue;
      left = Math.max(left, box.left); right = Math.min(right, box.right);
      top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom);
    }
    return right - left > 1 && bottom - top > 3 ? { left, right, top, bottom } : null;
  };
  const plate = (mark: Element) => mark.querySelector("svg")!.getBoundingClientRect();
  // A name that runs on may break onto a hidden second line: its first line is where it stands.
  const words = (node: Node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getClientRects()[0] ?? range.getBoundingClientRect(); };
  const inMark = (node: Element | null) => node?.closest('[aria-label^="Boosted"]') ?? null;
  const parts: { what: string; art: boolean; seen: ReturnType<typeof clip>; cut: boolean; start: { x: number; y: number } }[] = [];
  const walk = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const element = node instanceof Element ? node : null;
    const holder = element ?? node.parentElement!;
    const text = node.textContent!.trim();
    if (inMark(holder) || holder.closest(".vh, .k-roll, noscript, style")) continue;
    if (element ? !element.matches("svg, img, button") : !text) continue;
    const box = element?.getBoundingClientRect() ?? words(node);
    const seen = clip(holder, box);
    // A figure is read whole or not at all, so one with a digit out of sight is cut too.
    const figure = element ? null : holder.closest(".num, [data-holder-count]") ?? holder;
    const cut = figure !== null && /^[−+$]?[\d.,]+[KMB%]?$/.test(figure.textContent!.trim()) && (!seen || seen.right - seen.left < box.width - 1) && clip(figure, figure.getBoundingClientRect()) !== null;
    parts.push({ art: element?.matches("svg, img") || holder.closest(".k-tile, .gc-img > span, .lg-img > .lg-l") !== null, what: element ? element.getAttribute("aria-label") ?? element.tagName : text, seen, cut, start: { x: box.left, y: box.top + box.height / 2 } });
  }
  const marks = [...document.querySelectorAll('[aria-label^="Boosted"]')].map((mark) => {
    const { left, right, top, bottom, width } = plate(mark);
    // Three pixels in from each corner of its square is still on the round plate.
    const corners = [[left + 3, top + 3], [right - 3, top + 3], [left + 3, bottom - 3], [right - 3, bottom - 3]] as const;
    const target = mark.getBoundingClientRect();
    return {
      width,
      target: { width: target.width, height: target.height },
      right: Math.round(right),
      seen: clip(mark, plate(mark)),
      offscreen: left >= innerWidth || top >= innerHeight,
      pressed: corners.every(([x, y]) => inMark(document.elementFromPoint(x, y)) === mark),
    };
  });
  const pictures = [...document.querySelectorAll("main :is(.k-tile, .gc-img, .lg-img)")].map((picture) => picture.getBoundingClientRect())
    .filter(({ left, right, top, bottom }) => left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight)
    .map(({ left, right, top, bottom }) => inMark(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) === null);
  // Every button and small link beside the coin's own link, and the places where a press now reaches the mark.
  const controls = [...document.querySelectorAll("main :is(button, a)")].filter((control) => !inMark(control));
  const shown = controls.map((control) => clip(control, control.getBoundingClientRect()) !== null);
  const pressed = marked ?? [...document.querySelectorAll('[aria-label^="Boosted"]')].flatMap((mark) => {
    const { left, right, top, bottom } = mark.getBoundingClientRect();
    const spots: [number, number][] = [];
    for (let y = top - 18; y < bottom + 18; y += 5) for (let x = left - 18; x < right + 18; x += 5) {
      if (inMark(document.elementFromPoint(x, y))) spots.push([x, y]);
    }
    return spots;
  });
  const answers = pressed.map(([x, y]) => controls.indexOf(document.elementFromPoint(x, y)?.closest("button, a") as Element));
  const names = controls.map((control) => control.getAttribute("aria-label") ?? control.textContent!.trim());
  // The coin's own link lies under the whole card or row, so the mark stands on it by design.
  const coinLink = controls.map((control) => control.matches(".gc-a, .tr-a") || control.matches("a") && control.getBoundingClientRect().height > 50);
  return { marks, pictures, parts, pressed, answers, names, shown, coinLink };
}

/** Returns the marks it saw. */
async function assertMarkKeepsItsPlace(page: Page, css: string, plain: string, boosted: string, where: string) {
  await showMarkup(page, boosted, css);
  const after = await page.evaluate(readPlaces, null);
  await showMarkup(page, plain, css);
  const before = await page.evaluate(readPlaces, after.pressed);
  assert.equal(before.marks.length, 0);
  assert.equal(after.parts.length, before.parts.length, `${where}: a boost adds only its mark`);
  const pairs = after.parts.map((part, at) => ({ part, was: before.parts[at]! }));
  const moved = pairs.flatMap(({ part, was }) => {
    const by = [part.start.x - was.start.x, part.start.y - was.start.y] as const;
    return was.seen && part.seen && by.some((step) => Math.abs(step) > .6) ? [`${part.what} ${by.map((step) => step.toFixed(1)).join(",")}`] : [];
  });
  assert.deepEqual(moved, [], `${where}: nothing moves when a boost begins or ends`);
  assert.deepEqual(pairs.filter(({ part, was }) => part.cut && !was.cut).map(({ part }) => part.what), [], `${where}: a figure is whole or not there`);

  const words = after.parts.filter(({ seen, art }) => seen && !art);
  const marks = after.marks.filter(({ offscreen }) => !offscreen);
  assert.ok(marks.length > 0, `${where}: the coins carry the mark`);
  for (const { seen, width, pressed } of marks) {
    assert.ok(seen && seen.right - seen.left >= width - 1, `${where}: the mark is never cut`);
    assert.ok(pressed, `${where}: a press anywhere on the mark reaches the mark`);
    const under = words.filter(({ seen: box }) => Math.min(box!.right, seen.right) - Math.max(box!.left, seen.left) > 1
      && Math.min(box!.bottom, seen.bottom) - Math.max(box!.top, seen.top) > 5);
    assert.deepEqual(under.map(({ what }) => what), [], `${where}: the mark covers no words`);
  }
  assert.ok(after.pictures.length > 0 && after.pictures.every(Boolean), `${where}: the middle of the picture still opens the coin`);
  const opened = words.filter(({ seen }) => after.pressed.some(([x, y]) => x > seen!.left && x < seen!.right && y > seen!.top + 3 && y < seen!.bottom - 3));
  assert.deepEqual(opened.map(({ what }) => what), [], `${where}: a press on words does not open the mark's note`);
  const taken = before.answers.filter((control) => control >= 0 && !before.coinLink[control] && after.shown[control]).map((control) => before.names[control]);
  assert.deepEqual([...new Set(taken)], [], `${where}: the mark takes no press from another control`);
  return marks;
}

/** In a phone list every mark stands in one column, big enough for a finger. */
function assertFingerFinds(marks: Awaited<ReturnType<typeof assertMarkKeepsItsPlace>>, height: number, where: string) {
  assert.equal(new Set(marks.map(({ right }) => right)).size, 1, `${where}: the marks of a list share one column`);
  const { target } = marks[0]!;
  assert.ok(target.width >= 44 && target.height >= height, `${where}: a finger finds it, not ${target.width} by ${target.height}`);
}

test("the Boosted mark stands on the picture: no words under it, the picture still opens the coin, and nothing moves when a boost begins or ends", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const phone = await browser.newPage({ isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const desktop = await browser.newPage({ reducedMotion: "reduce" });
  const tablet = await browser.newPage({ hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  for (const page of [phone, desktop, tablet]) await page.route("**/*", route => route.abort());
  const cases: readonly (readonly [string, Page, readonly number[], (places: Places, on: boolean) => ReactNode, finger?: number])[] = [
    ["phone rows", phone, [320, 390], (places, on) => phoneRows(places, on, false), 44],
    ["Focus phone rows", phone, [320, 390], (places, on) => phoneRows(places, on, true), 36],
    ["phone cards", phone, [320, 390], phoneCards],
    ["phone strip", phone, [320, 390], strip],
    ["strip", desktop, [768, 1440], strip],
    ["cards", desktop, [768, 1440], cards],
    ["touch cards", tablet, [768, 1024], cards],
    ["table", desktop, [780, 860, 924, 940, 1100, 1400], table],
    ["touch table", tablet, [924], table],
    ["Launches rows", desktop, [780], lanes],
    ["touch Launches rows", tablet, [780], lanes],
  ];
  const { parts, styles } = await withStyles(loadPlaces);
  const runs = cases.flatMap(([name, page, widths, draw, finger]) => {
    const [plain, boosted] = [false, true].map((on) => renderToStaticMarkup(draw(parts, on)));
    // The other order can only change which of two equal rules wins, so its narrowest width is enough.
    return cssOrders(styles + POINTED).flatMap((css, order) => (order ? widths.slice(0, 1) : widths).map((width) =>
      ({ page, css, width, plain: plain!, boosted: boosted!, finger, where: `${name} at ${width}px, order ${order + 1}` })));
  });
  const failures: string[] = [];
  for (const { page, css, width, plain, boosted, finger, where } of runs) {
    await page.setViewportSize({ width, height: 1200 });
    try {
      const marks = await assertMarkKeepsItsPlace(page, css, plain, boosted, where);
      if (finger) assertFingerFinds(marks, finger, where);
    } catch (error) {
      failures.push(String((error as Error).message).slice(0, 420));
    }
  }
  assert.deepEqual(failures, []);
});
