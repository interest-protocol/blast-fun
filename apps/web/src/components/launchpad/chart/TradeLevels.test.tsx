import { spacedMarks, type NameBox, type SignalMark } from "../../charts/kline/trader-marks.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { MarketStreamHub, MarketStreamListener, MarketTrade } from "../market-stream-hub.ts";
import { installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { levelTape, withLevelHistory, tradeLevels, type Trade } from "../../charts/kline/trade-levels.ts";

installTestDom();
const { act, useContext, useMemo } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChartCoin, ChartLevels } = await import("../../charts/kline/chart-coin.ts");
const { keyChipRows, keyLevelName, keyNameBoxes, namesFrom, ticksUnderTags } = await import("../../charts/kline/level-study.ts");
const { levelStream } = await import("./level-stream.ts");
const { signalDetail } = await import("../../blast-ui/blocks/coin/wallet-tags.ts");
const { useTradeLevels } = await import("./use-trade-levels.ts");
const { TradeLevelSettings } = await import("../../blast-ui/blocks/coin/TradeLevelSettings.tsx");
const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { localTime } = await import("@blast/core/lib/format.ts");

const native = { quoteDecimals: 9, memeDecimals: 6, marketCap: false };
const buy = (cursor: string, quoteAmount: bigint, memeAmount = 1n): Trade => ({ cursor, kind: "buy", price: "1", side: "buy", quoteAmount, memeAmount });
const sell = (cursor: string, quote: bigint): Trade => ({ ...buy(cursor, quote), side: "sell" });
const whale = (trade: Trade): Trade => ({ ...trade, whale: true });
const SMART = new Set(["0xa"]);
const shape = (tape: readonly Trade[], smart?: ReadonlySet<string>) => tradeLevels(tape, native, smart).levels.map(level => [level.group, level.side, level.count, level.value]);

test("whale averages each side's whale-labelled fills in quote units, weighted by token quantity at the exact chart scale", () => {
  // Size alone never makes a whale: the unlabelled 900K fills stay out.
  const tape = [whale(buy("a", 9_000n, 3n)), whale(buy("b", 7_000n)), buy("big", 900_000n), ...Array.from({ length: 19 }, (_, i) => buy(String(i), 4_000n)),
    whale(sell("s1", 1_000n)), whale(sell("s2", 3_000n)), sell("s3", 900_000n)];
  assert.deepEqual(shape(tape), [["Whale", "buy", 2, 4], ["Whale", "sell", 2, 2]]);
  assert.deepEqual(tradeLevels(tape, { ...native, quoteUsd: "2.5" }).levels.map(l => l.value), [10, 5]);
  assert.deepEqual(tradeLevels(tape, { ...native, quoteUsd: "2500", marketCap: true }).levels.map(l => l.value), [10000, 5000]);
  assert.equal(tradeLevels(tape, { ...native, memeDecimals: null }).levels.length, 0);
});

test("in dollars a fill counts what it was worth then, and one without a dollar price what it is worth now", () => {
  // Two coins bought for 4 SUI: 2 at $0.50 a SUI and 2 at $1.
  const tape = [whale({ ...buy("a", 2_000_000_000n, 1_000_000n), volumeUsd: "1", timestampMs: 1 }), whale({ ...buy("b", 2_000_000_000n, 1_000_000n), volumeUsd: "2", timestampMs: 2 })];
  const price = { ...native, quoteUsd: "3", coins: 1 };
  const [level] = tradeLevels(tape, price).levels;
  assert.equal(level.value, 1.5);
  assert.deepEqual(level.marks?.map(mark => [mark.value, mark.usd]), [[1, 1], [2, 2]]);
  assert.equal(tradeLevels(tape, { ...price, quoteUsd: "3000", coins: 1000, marketCap: true }).levels[0].value, 1500);
  assert.equal(tradeLevels([tape[0], { ...tape[1], volumeUsd: null }], price).levels[0].value, 3.5);
  assert.equal(tradeLevels(tape, native).levels[0].value, 2, "in the quote coin the dollars play no part");
  assert.deepEqual(level.marks?.map(mark => mark.quote), [2_000_000_000n, 2_000_000_000n]);
  const [other] = tradeLevels([{ ...tape[0], otherPool: true }], price).levels;
  assert.deepEqual(other.marks?.map(mark => [mark.usd, mark.quote]), [[1, undefined]], "another pool's trade may be paid in another coin, so its card names no amount");
});

test("no whale means no level, and one whale on a side still gets its level", () => {
  assert.deepEqual(tradeLevels([buy("a", 3_000n), sell("b", 1_000n)], native), { sample: 2, levels: [] });
  assert.deepEqual(shape([buy("a", 3_000n), whale(sell("b", 1_000n))]), [["Whale", "sell", 1, 1]]);
  assert.deepEqual(shape([whale(buy("a", 3_000n)), whale(buy("b", 1_000n)), whale(buy("c", 2_000n)), whale(sell("d", 1_000n))]),
    [["Whale", "buy", 3, 2], ["Whale", "sell", 1, 1]]);
});

test("drop duplicate positions, alternate routing legs, zero amounts and fills outside the window", () => {
  const tape = [sell("s", 1000n), sell("s", 1000n), sell("z", 0n), buy("b", 90n, 0n), { ...sell("alt", 20n), coinSwapAlternate: true as const },
    ...Array.from({ length: 99 }, (_, i) => buy(String(i), 2000n)), sell("old", 50_000n), buy("old2", 60_000n)].map(whale);
  assert.deepEqual(tradeLevels(tape, native), { sample: 100, levels: [
    { group: "Whale", side: "buy", count: 99, value: 2, label: "2", marks: [] }, { group: "Whale", side: "sell", count: 1, value: 1, label: "1", marks: [] },
  ] });
});

test("Smart Money averages the trades of listed wallets, and a whale trade by one counts in both groups", () => {
  const by = (trader: string | null, trade: Trade): Trade => ({ ...trade, trader });
  const tape = [by("0xa", whale(buy("a", 9_000n, 3n))), by("0xa", buy("b", 7_000n)), by("0xb", whale(buy("c", 1_000n))), by(null, buy("d", 900_000n))];
  assert.deepEqual(shape(tape, SMART), [["Whale", "buy", 2, 2.5], ["Smart Money", "buy", 2, 4]]);
  assert.deepEqual(shape(tape), [["Whale", "buy", 2, 2.5]], "nobody is Smart Money before the list is read");
});

test("hidden tiny swaps roll the whole window forward and a replay never displaces a trade", () => {
  const history = [buy("2:0:0:0", 9000n), buy("1:0:0:0", 9000n)].map(whale);
  let live: readonly Trade[] = [];
  for (let i = 3; i <= 102; i++) live = levelTape(live, whale(buy(i + ":0:0:0", 1n)));
  assert.equal(levelTape(live, live[0]), live);
  assert.equal(tradeLevels(withLevelHistory(history, 2, live), native).levels[0].value, .001);
  assert.deepEqual(withLevelHistory(history, 102, live), history);
  assert.equal(levelTape(live, buy("103:0:0:0", 10n)).length, 100);
});

test("opening allocations cannot count again alongside their pot buy, nor can a fill without a price", () => {
  const pot = { ...buy("a", 9000n), kind: "opening_round_buy" };
  const allocation = { ...buy("b", 9000n), kind: "opening_round_fill" };
  const unpriced = { ...buy("c", 9000n), price: null };
  const tape = [pot, allocation, unpriced, buy("d", 3000n)].map(whale);
  assert.equal(tradeLevels(tape, native).levels[0].value, 6);
  assert.deepEqual(levelTape([pot], allocation), [pot]);
  assert.deepEqual(levelTape([pot], unpriced), [pot]);
});

test("a key level's name chip is blocked space at the plot's right edge", () => {
  const names = [{ value: 100, label: "ATH", text: "$21K" }, { value: 50, label: "Your entry", text: "$8.6K" }];
  const pixel = (value: number) => 300 - value * 2;
  const boxes = keyNameBoxes(names, pixel, 300, 400, text => text.length * 6);
  assert.equal(namesFrom(boxes, 24, 52), null, "no name in the last trade's rows");
  assert.equal(namesFrom(boxes, 80, 100), boxes[0]!.left, "it ends before the name in them");
  // ATH's line at y 100: its chip rides the line, against the price axis.
  assert.deepEqual(boxes[0], { top: 92, bottom: 108, left: 370, right: 398 });
  const close = keyNameBoxes([...names, { value: 99, label: "Graduation", text: "$21K" }], pixel, 300, 400, text => text.length * 6);
  assert.ok(close[2].top > close[0].bottom, "nearby on-screen chips stay distinct");
  // A level beyond the view is pinned at the edge; the arrow rides its name, as the axis has room for the value alone.
  assert.deepEqual(keyLevelName(-10, 300, { label: "Graduation · 1,420 SUI raised", value: "$15.7K" }),
    { y: 10, text: "Graduation · 1,420 SUI raised ↑", value: "$15.7K", pinned: true });
  // Two levels past the top edge stack, the higher one on top, instead of drawing over each other.
  const above = keyNameBoxes([{ value: 200, label: "Graduation", text: "$34K" }, { value: 250, label: "ATH", text: "$41K" }], pixel, 300, 400, text => text.length * 6);
  assert.deepEqual(above.map(box => box.top), [20, 2]);
  assert.deepEqual(above.map(box => box.right - box.left), ["Graduation ↑", "ATH ↑"].map(text => text.length * 6 + 10), "the marks keep clear of the arrow too");
  // Two equal levels below the view stack too: the first listed takes the edge row.
  const below = keyNameBoxes([{ value: -10, label: "Start", text: "$1K" }, { value: -10, label: "Your entry", text: "$1K" }, { value: 60, label: "Graduation", text: "$9K" }], pixel, 300, 400, text => text.length * 6);
  assert.deepEqual(below.slice(0, 2).map(box => box.bottom), [298, 280]);
  // A level on screen near the top keeps its chip clear of the two pinned rows (they end at 36).
  const crowded = keyNameBoxes([{ value: 200, label: "Graduation", text: "$34K" }, { value: 250, label: "ATH", text: "$41K" }, { value: 130, label: "Your entry", text: "$20K" }], pixel, 300, 400, text => text.length * 6);
  assert.deepEqual(crowded[2], { top: 38, bottom: 54, left: 398 - 60 - 10, right: 398 });
});

test("no level's name covers the current price: it steps to its own side, or to the other when that is full", () => {
  // Bought just above the price now: a 16px chip on an 18px tag would hide the price.
  assert.deepEqual(keyChipRows([148], 300, 150), [131]);
  assert.deepEqual(keyChipRows([152], 300, 150), [169]);
  assert.deepEqual(keyChipRows([100, 148], 300, 150), [100, 131], "a far level keeps its row");
  // The price at the plot's edge, and a level beyond it: the name goes to the side with room.
  assert.deepEqual(keyChipRows([-20], 300, 15), [34]);
  assert.deepEqual(keyChipRows([310], 300, 294), [275]);
  assert.deepEqual(keyChipRows([-40, -20], 300, 40), [10, 59], "one fits above, the nearer one goes below");
  assert.deepEqual(keyChipRows([12, 14], 40, 20), [12, 30], "a plot too short to clear the price keeps both names");
  assert.deepEqual(keyChipRows([148], 300), [148], "a chart with no price tag moves nothing");
});

test("the stream follows only this pool, carries its recovery checkpoint and unsubscribes", () => {
  const pool = "blast_curve:0x" + "1".repeat(64);
  let stop = 0;
  let listener: MarketStreamListener | undefined;
  const stream = levelStream(pool, null, () => ({
    subscribe(request) {
      assert.deepEqual(request.pools, [pool]);
      listener = request.listener;
      return { ready: () => true, state: () => "live", stop: () => { stop++; } };
    },
  }));
  const unsubscribe = stream.subscribe(() => {});
  assert.ok(listener);
  listener.state("live");
  listener.fence?.(pool, 11, { lastEvent: 10 });
  const frame: MarketTrade = { poolKey: pool, checkpoint: 12, summary: null, trade: {
    ...buy("12:0:0:0", 10n), trader: null, volumeUsd: null, digest: "tx", venueSwap: null, timestampMs: 1,
  } };
  listener.trade?.({ ...frame, poolKey: "other" });
  assert.equal(stream.snapshot().trades.length, 0);
  listener.trade?.(frame);
  assert.equal(stream.snapshot().trades.length, 1);
  listener.trade?.({ ...frame, trade: { ...frame.trade, cursor: "12:0:1:0", whale: true } });
  for (let i = 2; i < 110; i++) listener.trade?.({ ...frame, trade: { ...frame.trade, cursor: `12:0:${i}:0` } });
  assert.equal(stream.snapshot().trades.some(trade => trade.whale), false, "a hundred newer trades fill the tape");
  assert.deepEqual(stream.snapshot().whales.map(trade => trade.cursor), ["12:0:1:0"], "and never roll the whale away");
  listener.state("reconnecting");
  assert.equal(stream.snapshot().live, false);
  listener.fence?.(pool, 19, { lastEvent: 18 });
  listener.state("live");
  assert.equal(stream.snapshot().through, 19);
  assert.deepEqual(withLevelHistory([], 19, stream.snapshot().trades), []);
  unsubscribe();
  assert.equal(stop, 1);
});

/** `opening`: how often the menu was opened before. `listed`: a coin of another launchpad, which has no list of big trades. */
function Study({ pool, priced = true, info = false, listed = false, opening = 0 }: Readonly<{ pool: string; priced?: boolean; info?: boolean; listed?: boolean; opening?: number }>) {
  const from = useMemo(() => listed ? null : { source: { coinType: COIN }, expected: null, pools: [pool] }, [listed, pool]);
  const levels = useTradeLevels({ ...native, memeDecimals: priced ? native.memeDecimals : null, expected: null, pool, from });
  return levels && <ChartLevels value={levels.result?.levels ?? null}>
    <TradeLevelSettings key={`${info} ${opening}`} {...levels} info={info} /><Values />
  </ChartLevels>;
}

function Values() {
  return <output>{useContext(ChartLevels)?.map(level => level.group + " " + level.side).join(",")}</output>;
}

const CETUS = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
const LEVEL_PREFERENCES = ["smart-money", "large-trades"];

const COIN = `0x${"3".repeat(64)}::froggy::FROGGY`;
/** Where the chart reads the coin's whales, and Smart Money's latest swaps. */
const BIG_TRADES = `/api/launchpad/market/coins/${COIN}/trades?limit=150&min_usd=500`;
const RECENT_TRADES = `/api/launchpad/market/pools/${CETUS.trades[0].pool_key.replace(":", "/")}/trades?limit=100`;

/** The wallet behind two of the captured whale trades. */
const LISTED = "0x9f33a6fc03a9dca7e431f38f3fcd5c1f2f646061aaa2b21bc22d7a760d067aac";

type Row = Record<string, unknown>;
/** The coin's big trades: the newest sale the captured page has too, an older buy, and an older sale on another pool. */
const BIG: readonly Row[] = [
  CETUS.trades[3],
  { ...CETUS.trades[1], cursor: "9:2:0:0", volume_usd: "900" },
  { ...CETUS.trades[4], cursor: "8:2:0:0", volume_usd: "700", pool_key: `cetus:0x${"4".repeat(64)}` },
];

/** Serves the captured Cetus page, whose six swaps carry whale on three, `big`, and the Smart Money list, which `paths` leaves out. */
function serveTape(paths: string[], big: () => Response | readonly Row[] = () => BIG, smart = () => Response.json({ asOfMs: Date.now(), wallets: [{ wallet: LISTED, smart: true }, { wallet: CETUS.trades[0].trader, smart: false }] })) {
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const path = String(input);
    const provenance = { ...CETUS.provenance, observed_ms: Date.now(), timestamp_ms: Date.now(), lag_ms: 0 };
    if (path.endsWith("/status")) return Response.json({ provenance });
    if (path === "/api/social/home/smart-money?leaderboard=1") return smart();
    paths.push(path);
    const found = path === BIG_TRADES ? big() : CETUS.trades;
    if (found instanceof Response) return found;
    return Response.json({ ...CETUS, provenance, trades: found, ...(path === BIG_TRADES && { searched_to: { cursor: "1:0:0:0", timestamp_ms: Date.UTC(2026, 11, 3, 12) } }) });
  };
  return () => { globalThis.fetch = previous; };
}

test("opt in once, read the routed history and clear the study with the same switch", async () => {
  const pool = CETUS.trades[0].pool_key;
  const paths: string[] = [];
  const restore = serveTape(paths);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  localStorage.setItem("blast.coin-chart.smart-money", "off");
  try {
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} />)));
    const toggle = host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Whale"]')!;
    assert.equal(paths.length, 0);
    await act(async () => toggle.click());
    await act(async () => settleQueries(client));
    assert.deepEqual(paths.toSorted(), [BIG_TRADES, RECENT_TRADES]);
    assert.equal(host.querySelector("output")?.textContent, "Whale buy,Whale sell", host.textContent ?? "");
    assert.match(toggle.getAttribute("aria-description") ?? "", /Avg buy .*\(2 trades\).*Avg sell .*\(2 trades\).*From trades since Dec 3, 2026/,
      "the pool's newest whales, small ones too, and the older big buy; one in both lists counts once, and one paid in an unknown coin has no price here");
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} priced={false} opening={1} />)));
    assert.equal(host.querySelector('[aria-label="Whale"]'), null, "trades nobody can price leave no row that does nothing");
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} />)));
    await act(async () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Whale"]')!.click());
    assert.equal(host.querySelector("output")?.textContent, "");
    assert.equal(localStorage.getItem("blast.coin-chart.large-trades"), "off");
  } finally {
    await act(async () => root.unmount());
    restore();
    client.clear();
    host.remove();
    for (const name of LEVEL_PREFERENCES) localStorage.removeItem("blast.coin-chart." + name);
  }
});

test("Smart Money and Whale read their own trades once and switch independently", async () => {
  const pool = CETUS.trades[0].pool_key;
  const paths: string[] = [];
  const restore = serveTape(paths);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  const render = (info = false) => act(async () => root.render(withQueryClient(client, <Study pool={pool} info={info} />)));
  const output = () => host.querySelector("output")?.textContent;
  const toggle = async (label: string) => {
    await act(async () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="' + label + '"]')!.click());
    await act(async () => settleQueries(client));
  };
  try {
    await render();
    await act(async () => settleQueries(client));
    assert.deepEqual([...host.querySelectorAll('[role="switch"]')].map(control => control.getAttribute("aria-checked")), ["false", "false"], "both groups wait to be asked for");
    assert.deepEqual([output(), paths], ["", []], "and cost no read until then");
    await toggle("Smart Money");
    assert.ok([...host.querySelectorAll('[role="switch"]')].every(control => control.classList.contains("xs")), "a larger switch is as tall as a desktop row, so it touches the next one");
    assert.equal(host.querySelector('[aria-label="Smart Money"]')?.getAttribute("aria-checked"), "true");
    assert.equal(host.querySelector('[aria-label="Whale"]')?.getAttribute("aria-checked"), "false");
    assert.equal(output(), "Smart Money buy,Smart Money sell");
    assert.match(host.querySelector('[role="switch"][aria-label="Smart Money"]')?.getAttribute("aria-description") ?? "",
      /^Top 50 by net realized profit on Blast, in profit only\. · Avg buy .+ \(1 trade\) · Avg sell .+ \(1 trade\) · Last 6 trades$/, "the listed wallet's trades, never the one of the wallet that is not smart");
    await toggle("Whale");
    assert.equal(output(), "Whale buy,Whale sell,Smart Money buy,Smart Money sell", "the listed wallet's two whale trades count in both");
    assert.deepEqual(paths, [RECENT_TRADES, BIG_TRADES]);
    await toggle("Smart Money");
    assert.equal(output(), "Whale buy,Whale sell");
    assert.equal(localStorage.getItem("blast.coin-chart.smart-money"), "off");
    assert.equal(localStorage.getItem("blast.coin-chart.large-trades"), "on");
    await render(true);
    assert.equal(host.textContent?.match(/Avg buy/g)?.length, 1);
    assert.match(host.textContent ?? "", /From trades since Dec 3, 2026\./);
    assert.doesNotMatch(host.textContent ?? "", /wallets|Top Traders|Large trades/);
    assert.equal(host.querySelector('[role="switch"]'), null);
    assert.equal(paths.length, 2);
  } finally {
    await act(async () => root.unmount());
    restore();
    client.clear();
    host.remove();
    for (const name of LEVEL_PREFERENCES) localStorage.removeItem("blast.coin-chart." + name);
  }
});

test("Smart Money keeps its row while the menu is open when its list cannot be read, then leaves it and its guide, and Whale still draws", async () => {
  const pool = CETUS.trades[0].pool_key;
  const restore = serveTape([], undefined, () => new Response(null, { status: 503 }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  for (const name of LEVEL_PREFERENCES) localStorage.setItem("blast.coin-chart." + name, "on");
  try {
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} />)));
    await act(async () => settleQueries(client));
    assert.equal(host.querySelector("output")?.textContent, "Whale buy,Whale sell");
    assert.equal(host.querySelector('[aria-label="Smart Money"]')?.closest("[data-ui-row]")?.textContent, "Smart MoneyUnavailable", "no row leaves an open menu");
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} opening={1} />)));
    assert.equal(host.querySelector('[aria-label="Smart Money"]'), null);
    assert.doesNotMatch(host.textContent ?? "", /navailable/);
    assert.match(host.querySelector('[aria-label="Whale"]')?.getAttribute("aria-description") ?? "", /Avg buy/);
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} info />)));
    assert.doesNotMatch(host.textContent ?? "", /Smart Money|navailable/);
  } finally {
    await act(async () => root.unmount());
    restore();
    client.clear();
    host.remove();
    for (const name of LEVEL_PREFERENCES) localStorage.removeItem("blast.coin-chart." + name);
  }
});

for (const [name, listed, paths] of [
  ["a server that knows no such list", false, [BIG_TRADES, RECENT_TRADES]],
  ["a coin of another launchpad", true, [RECENT_TRADES]],
] as const) {
  test(`without the big trades, whales are the newest trades' own: ${name}`, async () => {
    const read: string[] = [];
    const restore = serveTape(read, () => Response.json({ error: { code: "not_found", message: "no such route" } }, { status: 404 }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = createTestQueryClient();
    localStorage.setItem("blast.coin-chart.smart-money", "off");
    localStorage.setItem("blast.coin-chart.large-trades", "on");
    try {
      await act(async () => root.render(withQueryClient(client, <Study pool={CETUS.trades[0].pool_key} listed={listed} />)));
      await act(async () => settleQueries(client));
      assert.deepEqual([...new Set(read)].toSorted(), paths);
      assert.equal(host.querySelector("output")?.textContent, "Whale buy,Whale sell");
      assert.match(host.querySelector('[aria-label="Whale"]')?.getAttribute("aria-description") ?? "", /Avg buy .*\(1 trade\).*Avg sell .*\(2 trades\) · Last 6 trades$/);
    } finally {
      await act(async () => root.unmount());
      restore();
      client.clear();
      host.remove();
      for (const key of LEVEL_PREFERENCES) localStorage.removeItem("blast.coin-chart." + key);
    }
  });
}

test("a coin that graduates keeps its curve's live whales and reads its big trades again", async (t) => {
  const { tabMarketStream } = await import("../market-stream-hub.ts");
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: window.WebSocket });
  t.after(() => socket ? Object.defineProperty(globalThis, "WebSocket", socket) : Reflect.deleteProperty(globalThis, "WebSocket"));
  const curve = "blast_curve:0x" + "1".repeat(64);
  const venue: string = CETUS.trades[0].pool_key;
  const read: string[] = [];
  const restore = serveTape(read, () => []);
  const listeners = new Map<string, MarketStreamListener>();
  t.mock.method(tabMarketStream()!, "observe", () => () => {});
  t.mock.method(tabMarketStream()!, "subscribe", (request: Parameters<MarketStreamHub["subscribe"]>[0]) => {
    listeners.set(request.pools[0]!, request.listener);
    return { ready: () => true, state: () => "live" as const, stop: () => {} };
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  localStorage.setItem("blast.coin-chart.smart-money", "off");
  localStorage.setItem("blast.coin-chart.large-trades", "on");
  const show = async (pool: string, coin = COIN) => {
    await act(async () => root.render(withQueryClient(client, <ChartCoin value={coin}><Study pool={pool} /></ChartCoin>)));
    await act(async () => settleQueries(client));
  };
  const buys = () => /Avg buy \S+ \((\d+) trades?\)/.exec(host.querySelector('[aria-label="Whale"]')?.getAttribute("aria-description") ?? "")?.[1];
  const bigReads = () => read.filter(path => path === BIG_TRADES).length;
  try {
    await show(venue);
    assert.equal(buys(), "1", "the venue's own, before anything is live");
    await show(curve);
    const reads = bigReads();
    await act(async () => listeners.get(curve)!.trade?.({ poolKey: curve, checkpoint: 90, summary: null, trade: {
      ...whale(buy("90:0:0:0", 2_000_000n, 1_000_000_000n)), trader: null, volumeUsd: "2000", digest: "tx", venueSwap: null, timestampMs: 1,
    } }));
    await show(venue);
    assert.equal(buys(), "2", "the live buy that took the coin over stays");
    assert.equal(bigReads(), reads + 1);
    await show(venue, COIN.replaceAll("froggy", "other"));
    assert.equal(buys(), "1", "another coin starts without it");
  } finally {
    await act(async () => root.unmount());
    restore();
    client.clear();
    host.remove();
    for (const key of LEVEL_PREFERENCES) localStorage.removeItem("blast.coin-chart." + key);
  }
});

test("a group with no labelled trade in the sample says so", async (t) => {
  // With the server's sizes a curve and a pool have different lines, so a menu that forgot its place says the wrong one.
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  installCoinCatalog(LISTED_COIN_ROWS.map(row => ({ ...row, label_cutoffs: { whale_curve_trade_usd: "500", whale_pool_trade_usd: "1000" } })));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const off = { on: false, toggle() {} };
  const result = { sample: 4, whalesSince: null, levels: [{ group: "Whale", side: "buy", count: 1, label: "$2" }] as const };
  try {
    await act(async () => root.render(<TradeLevelSettings {...off} pending={false} result={result} groups={{ smart: { on: true, toggle() {} } }} />));
    const description = (label: string) => host.querySelector('[role="switch"][aria-label="' + label + '"]')?.getAttribute("aria-description") ?? "";
    // The wording is the shared tag vocabulary's (`wallet-tags.ts`); the menu adds its sample and status.
    const row = (label: string) => host.querySelector('[role="switch"][aria-label="' + label + '"]')?.closest("[data-ui-row]")?.textContent;
    assert.equal(description("Smart Money"), `${signalDetail("Smart Money")} · None of the last 4 trades`);
    assert.equal(row("Smart Money"), "Smart MoneyNone recent", "the row says it in two words, so its name keeps one line");
    assert.equal(description("Whale"), `${signalDetail("Whale")} · From all trades`);
    await act(async () => root.render(<TradeLevelSettings on toggle={() => {}} pending={false} result={{ whalesSince: null, levels: [] }} place="pool" />));
    assert.equal(description("Whale"), "One trade of $1,000 or more. · No whale trades yet");
    assert.equal(row("Whale"), "WhaleNone yet");
    await act(async () => root.render(<TradeLevelSettings on toggle={() => {}} pending={false} result={{ whalesSince: Date.UTC(2025, 11, 3, 12), levels: [] }} />));
    assert.equal(row("Whale"), "WhaleNone since Dec 3, 2025", "a search that stopped says how far back it went");
    const today = Date.now();
    await act(async () => root.render(<TradeLevelSettings on toggle={() => {}} pending={false} result={{ sample: 100, whalesSince: today, levels: [] }} />));
    assert.equal(row("Whale"), `WhaleNone since ${localTime(today)}`, "today it says the time");
    await act(async () => root.render(<TradeLevelSettings on toggle={() => {}} pending={false} result={{ sample: 100, levels: [] }} />));
    assert.equal(row("Whale"), "WhaleNone recent", "a coin without a list of big trades keeps to its newest ones");
    await act(async () => root.render(<TradeLevelSettings on toggle={() => {}} info pending={false} result={{ sample: 100, levels: [] }} />));
    assert.match(host.textContent ?? "", /No recent whale trades/);
    for (const [sample, words] of [[1, "Not in the last trade"], [0, "No trades yet"]] as const) {
      await act(async () => root.render(<TradeLevelSettings {...off} pending={false} result={{ sample, levels: [] }} groups={{ smart: { on: true, toggle() {} } }} />));
      assert.equal(description("Smart Money"), `${signalDetail("Smart Money")} · ${words}`);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

const { traderMarks, positionSignals } = await import("../../charts/kline/trader-marks.ts");
const { edgePriceBoxes } = await import("../../charts/kline/people-bubbles.ts");
/** Each group's levels and markers from fills of that group, one per timestamp. */
function groupLevels(groups: Readonly<{ whale?: true; smart?: true }>, ...times: number[]) {
  const tape = times.map(timestampMs => ({ ...buy(String(timestampMs), 9000n, 3n), timestampMs, whale: groups.whale, trader: "0xa" }));
  return tradeLevels(tape, { ...native }, groups.smart && SMART).levels;
}

test("a fill with both labels shares one marker carrying both groups", () => {
  const both = groupLevels({ whale: true, smart: true }, 120001);
  assert.deepEqual(both.map(l => [l.group, l.value, l.side, l.count]), [["Whale", 3, "buy", 1], ["Smart Money", 3, "buy", 1]]);
  const marks = traderMarks(both, "1m", new Map([[120000, 77]]), value => value * 40, 300, 240);
  assert.deepEqual(marks, [{ x: 77, y: 120, side: "buy", smart: true, whale: true, bucket: 120000, fills: [
    { group: "Smart Money", side: "buy", timestampMs: 120001, trader: "0xa" },
    { group: "Whale", side: "buy", timestampMs: 120001, trader: "0xa" },
  ] }]);
});

test("the newest visible candle keeps its only matching trade while clipped and missing candles stay empty", () => {
  const trade = { side: "buy" as const, label: "buy", group: "Whale" as const, count: 1, value: 42, marks: [{ value: 42, timestampMs: 120001 }] };
  const draw = (x: number) => traderMarks([trade], "1m", new Map([[60000, 50], [120000, x]]), v => v, 160, 320);
  assert.deepEqual(draw(310).map(({ x, y }) => [x, y]), [[310, 42]]);
  assert.equal(draw(319).length, 1);
  assert.deepEqual(draw(321), []);
  assert.equal(traderMarks([trade], "1m", new Map([[120000, 180]]), () => 22, 160, 320).length, 1, "a fill at the top of a phone's plot");
  const shared = traderMarks([trade, { ...trade, group: "Smart Money" as const }], "1m", new Map([[120000, 180]]), v => v, 160, 320);
  assert.deepEqual(shared.map(mark => [mark.smart, mark.whale]), [[true, true]]);
  assert.deepEqual(traderMarks([trade], "1m", new Map([[60000, 50]]), v => v, 160, 320), []);
});

test("short plots distinguish opposite trades at the same price", () => {
  const trade = { side: "buy" as const, value: 0, label: "buy", count: 2, group: "Smart Money" as const, marks: [{ value: 42, timestampMs: 120001 }] };
  const pair = traderMarks([trade, { ...trade, side: "sell" }], "1m", new Map([[60000, 18], [120000, 20], [180000, 22]]), v => v, 79, 320);
  const bars = [{ x: 20, high: 40, low: 44 }];
  const placed = positionSignals(pair, bars, 0, 79, 320);
  assert.deepEqual(placed.map(m => [m.x, m.y, m.side]), [[20, 62, "buy"], [20, 22, "sell"]]);
  const shared = positionSignals(pair, bars, 10, 64, 320, true);
  assert.equal(shared.length, 1);
  assert.equal(shared[0].hit, 44);
  assert.deepEqual(shared[0].fills.map(fill => fill.side), ["buy", "sell"]);
  assert.deepEqual(positionSignals(pair, bars, 25, 52, 320), []);
});

test("shared candles keep every group inspectable and favour the highlighted symbol", () => {
  const smart = groupLevels({ smart: true }, 120001, 190001);
  const whales = groupLevels({ whale: true }, 120001, 190001);
  const bars = [{ x: 65, high: 68, low: 72 }, { x: 112, high: 70, low: 74 }];
  const positions = new Map([[120000, 65], [180000, 112]]);
  for (const focus of [false, true]) {
    const levels = [...smart, ...whales.map(level => ({ ...level, dim: focus }))];
    const raw = traderMarks(levels, "1m", positions, () => 70, 180, 240);
    const marks = positionSignals(raw, bars, 32, 180, 240);
    assert.deepEqual(marks.map(mark => mark.fills.length), [2, 2]);
    assert.deepEqual(marks.map(mark => mark.fills[0].group), [focus ? "Smart Money" : "Whale", "Smart Money"]);
    assert.deepEqual(marks.map(mark => mark.fills[0].timestampMs), [190001, 120001]);
  }
});

test("phone touch targets can stagger a missing group without moving it to another candle", () => {
  const smart = groupLevels({ smart: true }, 120001);
  const whales = groupLevels({ whale: true }, 190001);
  const bars = [{ x: 65, high: 68, low: 72 }, { x: 96, high: 70, low: 74 }];
  const raw = traderMarks([...smart, ...whales], "1m", new Map([[120000, 65], [180000, 96]]), () => 70, 180, 240);
  const marks = positionSignals(raw, bars, 32, 180, 240, true);
  assert.deepEqual(marks.map(mark => mark.x).sort(), [65, 96]);
  assert.ok(Math.abs(marks[0].y - marks[1].y) >= 44);
  assert.equal(marks.find(mark => mark.stem)?.stem, 72);
});

test("phone signals keep both sides of one group and the full tap area at either edge", () => {
  const trade = { side: "buy" as const, label: "buy", group: "Smart Money" as const, count: 1, value: 42, marks: [{ value: 42, timestampMs: 120001 }] };
  const levels = [trade, { ...trade, side: "sell" as const, marks: [{ value: 42, timestampMs: 180001 }] }];
  for (const x of [0, 8, 310, 319]) {
    const nearby = x < 22 ? 38 : 280;
    const bars = [x, nearby].map(pos => ({ x: pos, high: 70, low: 72 }));
    const raw = traderMarks(levels, "1m", new Map([[120000, x], [180000, nearby]]), () => 70, 220, 320);
    const pins = positionSignals(raw, bars, 32, 220, 320, true);
    assert.deepEqual(pins.map(pin => pin.side).sort(), ["buy", "sell"]);
    assert.ok(pins.every(pin => pin.x >= 22 && pin.x <= 298));
    assert.ok(Math.abs(pins[0].y - pins[1].y) >= 44);
    assert.equal(pins.find(pin => pin.side === "buy")?.anchorX, x);
  }
});

test("a trader's own pin slides past the name of their entry, on either side, and only when it would cover it", () => {
  const trade = { side: "buy" as const, label: "buy", group: "Smart Money" as const, count: 1, value: 42, marks: [{ value: 42, timestampMs: 120001 }] };
  const entry = { top: 92, bottom: 108, left: 250, right: 318 };
  const pin = (side: "buy" | "sell", x: number) => {
    const raw = traderMarks([{ ...trade, side }], "1m", new Map([[120000, x]]), () => 100, 220, 320);
    return positionSignals(raw, [{ x, high: 98, low: 102 }], 32, 220, 320, false, [entry]).map(mark => [mark.x, mark.y, mark.stem]);
  };
  // A pin is 28px: at 120 it would start at 106, two pixels over the name.
  assert.deepEqual(pin("buy", 290), [[290, 124, 102]]);
  assert.deepEqual(pin("sell", 290), [[290, 76, 98]]);
  assert.deepEqual(pin("buy", 100), [[100, 120, undefined]], "left of the name nothing moves");
  // Two groups on neighbouring candles: the second pin's free lane (y 166) is the name's own row, so it goes above.
  const crowd = traderMarks([trade, { ...trade, group: "Whale" as const, marks: [{ value: 42, timestampMs: 180001 }] }], "1m", new Map([[120000, 280], [180000, 290]]), () => 100, 260, 320);
  const wicks = [{ x: 280, high: 98, low: 100 }, { x: 290, high: 98, low: 100 }];
  const lanes = (names: Parameters<typeof positionSignals>[6]) => positionSignals(crowd, wicks, 0, 260, 320, true, names).map(mark => mark.y);
  assert.ok(lanes([]).includes(166), "the lane under test");
  assert.ok(!lanes([{ top: 158, bottom: 174, left: 250, right: 318 }]).includes(166));
});

test("a pin keeps clear of the lowest price and of a line's name, and none is lost for it", () => {
  const trade = { side: "buy" as const, label: "buy", group: "Whale" as const, count: 1, value: 42, marks: [{ value: 42, timestampMs: 120001 }] };
  const covered = (pin: SignalMark, box: NameBox) => pin.x + 16 > box.left && pin.x - 16 < box.right && pin.y + 16 > box.top && pin.y - 16 < box.bottom;
  // The lowest candle's own buy, and a buy two candles on, over the end of the price's text.
  const wicks = [{ x: 100, high: 60, low: 150 }, { x: 150, high: 60, low: 146 }, { x: 400, high: 20, low: 40 }];
  const [, low] = edgePriceBoxes(wicks.map(({ x, high, low }) => ({ x, top: high, bottom: low })), 900, { high: 50, low: 50 });
  const raw = traderMarks([trade, { ...trade, marks: [{ value: 42, timestampMs: 180001 }] }], "1m", new Map([[120000, 100], [180000, 150]]), () => 140, 200, 900);
  assert.ok(positionSignals(raw, wicks, 0, 200, 900).every((pin) => covered(pin, low!)), "without the price both stand on it");
  const pins = positionSignals(raw, wicks, 0, 200, 900, false, [low!], 3);
  assert.equal(pins.length, 2);
  for (const pin of pins) assert.ok(!covered(pin, low!) && pin.y > 150, "clear of it, still under its candle");

  // The high's name lies on the newest candle, whose top leaves no place over it and whose low none under it.
  const name = { left: 800, right: 898, top: 8, bottom: 24 }, full = [{ x: 860, high: 34, low: 190 }, { x: 770, high: 90, low: 120 }];
  const sell = traderMarks([{ ...trade, side: "sell" as const }], "1m", new Map([[120000, 860]]), () => 40, 200, 900);
  const [aside] = positionSignals(sell, full, 0, 200, 900, false, [name], 3);
  assert.ok(aside && !covered(aside, name) && aside.x === 784 && aside.anchorX === 860, JSON.stringify(aside));
  // No room anywhere: it still shows.
  assert.equal(positionSignals(sell, full, 0, 200, 900, false, [{ left: 0, right: 900, top: 0, bottom: 200 }], 3).length, 1);
  // Two pins with room for one of them under the price: the other stays where it was.
  const near = [{ x: 100, high: 60, low: 150 }, { x: 118, high: 60, low: 110 }];
  const two = traderMarks([trade, { ...trade, marks: [{ value: 42, timestampMs: 180001 }] }], "1m", new Map([[120000, 100], [180000, 118]]), () => 100, 200, 900);
  assert.equal(positionSignals(two, near, 40, 200, 900, false, [{ left: 90, right: 200, top: 112, bottom: 164 }], 3).length, positionSignals(two, near, 40, 200, 900).length);
});

test("repeated buys cannot exhaust the pin budget before an older sell", () => {
  const bars = Array.from({ length: 28 }, (_, i) => ({ x: 24 + i * 36, high: 100, low: 105 }));
  const levels = bars.map((_, i) => ({
    side: i ? "buy" as const : "sell" as const, label: "trade", group: "Smart Money" as const,
    count: 1, value: 42, marks: [{ value: 42, timestampMs: (i + 1) * 60000 }],
  }));
  const positions = new Map(bars.map((bar, i) => [(i + 1) * 60000, bar.x]));
  const raw = traderMarks(levels, "1m", positions, () => 100, 220, 1024);
  const pins = positionSignals(raw, bars, 32, 220, 1024);
  assert.equal(pins.length, 24);
  assert.ok(pins.some(pin => pin.side === "sell" && pin.x === 24));
});

test("screen-space collisions prefer recent fills and restore detail on zoom", () => {
  const marks = [10, 11, 12, 40].map(x => ({ x, y: 80, whale: false, smart: true, side: "buy" as const }));
  assert.deepEqual(spacedMarks(marks, 10).map(mark => mark.x), [40, 12]);
  assert.equal(spacedMarks(marks.map(mark => ({ ...mark, x: mark.x * 30 })), 10).length, 4);
  assert.equal(spacedMarks(marks, 1)[0]?.x, 40);
});

test("the newest fill cannot crowd out another group's only visible trade when both fit", () => {
  const smart = { x: 90, y: 80, whale: false, smart: true, side: "buy" as const };
  const big = { ...smart, x: 100, whale: true, smart: false };
  const older = { ...big, x: 40 };
  assert.deepEqual(spacedMarks([older, smart, big], 2), [smart, older]);
  assert.deepEqual(spacedMarks([{ ...smart, dim: true }, big], 2), [big]);
  const dimmed = [older, smart, big].map(mark => ({ ...mark, dim: true }));
  assert.deepEqual(spacedMarks(dimmed, 2).map(mark => mark.x), [90, 40]);
});

test("crowded groups retry older fills before dropping a group", () => {
  const smart = { x: 90, y: 80, whale: false, smart: true, side: "buy" as const };
  const big = { ...smart, x: 100, whale: true, smart: false };
  const earlier = { ...smart, x: 40 };
  const marks = [smart, earlier, big, { ...big, x: 80 }];
  assert.deepEqual(spacedMarks(marks, 2), [big, earlier]);
  assert.deepEqual(spacedMarks([big, smart, { ...big, x: 80 }, { ...big, x: 100, y: 90 }, earlier], 2), [earlier, big]);
});

test("whale markers use individual fills and never change the weighted level", () => {
  const tape = [{ ...buy("a", 1000n), timestampMs: 42 }, { ...buy("b", 3000n), timestampMs: 43 }].map(whale);
  const [line] = tradeLevels(tape, { ...native }).levels;
  assert.equal(line?.value, 2);
  assert.deepEqual(line.marks, [{ timestampMs: 42, value: 1, quote: 1000n, meme: 1n }, { timestampMs: 43, value: 3, quote: 3000n, meme: 1n }], "each fill keeps its exact amounts for the tooltip");
  const trader = "0x" + "3".repeat(64);
  const enriched = tradeLevels([{ ...tape[0], trader }, tape[1]], { ...native });
  assert.deepEqual(enriched.levels[0]?.marks?.map(mark => mark.trader), [trader, undefined]);
});

test("a level's name leaves the newest candles for the left edge, when that is free", async () => {
  const { clearOfCandles } = await import("../../charts/kline/level-study.ts");
  const box = { top: 100, bottom: 116, left: 260, right: 318 };
  const candle = (x: number, high: number, low: number) => ({ left: x - 10, right: x + 10, high, low });
  assert.deepEqual(clearOfCandles(box, [candle(300, 90, 140)]), { ...box, left: 2, right: 60 });
  assert.equal(clearOfCandles(box, [candle(300, 90, 140), candle(30, 90, 140)]), box, "both sides are taken: it keeps its place by its value");
  assert.equal(clearOfCandles(box, [candle(300, 20, 60)]), box, "no candle in its row");
});

test("on a wide plot a name covering the newest of a thousand candles moves left, reading only the candles near an edge", async t => {
  const { utils } = await import("klinecharts");
  t.mock.method(utils, "calcTextWidth", () => 60);
  const { drawnNameBoxes } = await import("../../charts/kline/level-study.ts");
  const width = 1_000, space = 4;
  const bars = Array.from({ length: 1_000 }, (_, index) => ({ timestamp: index, high: index < 900 ? 20 : 110, low: index < 900 ? 10 : 90 }));
  let converted = 0, period = "minute";
  const chart = {
    getDataList: () => bars,
    getVisibleRange: () => ({ realFrom: 750, realTo: 1_000 }),
    getBarSpace: () => ({ bar: space, halfGapBar: space / 2 }),
    getOverlays: () => [],
    getPeriod: () => ({ type: period, span: 1 }),
    getStyles: () => ({ yAxis: { tickText: { family: "sans-serif" } } }),
    convertToPixel: (points: { timestamp: number }[]) => { converted += points.length; return points.map(({ timestamp }) => ({ x: (timestamp - 750) * space })); },
  } as unknown as Parameters<typeof drawnNameBoxes>[0];
  const draw = (value: number) => drawnNameBoxes(chart, [{ value, label: "Chart high", text: "$100" }], (price) => 200 - price, { width, height: 200 })[0]!;
  assert.equal(draw(100).left, 2, "the newest candles stand in its row");
  assert.ok(draw(150).left > width / 2, "nothing is in its row at the right");
  period = "second";
  assert.equal(draw(150).left, 2, "Live keeps the right for each buy and sell as it lands");
  period = "minute";
  assert.ok(converted < bars.length / 5, `${converted} candles converted for two draws`);
});

test("the Overlays panel stands beside the chart, or over its oldest candles where the chart ends at the window's edge", async () => {
  const { panelAnchor } = await import("../../blast-ui/blocks/coin/overlays-anchor.ts");
  const button = { x: 700, y: 200, width: 100, height: 32 };
  assert.deepEqual(panelAnchor(button, { x: 0 }, 1_290), button);
  // A tablet: 13 px in from the chart's left once the popover adds its 64 px, under the button's row.
  assert.deepEqual(panelAnchor(button, { x: 16 }, 820), { x: 16 + 13 - 64, y: 240, width: 0, height: 0 });
  assert.deepEqual(panelAnchor(button, undefined, 820), button, "a chart it cannot find");
});

test("no axis number shows from under a line's value, nor from under the price now", () => {
  const ticks = [22_000, 20_000, 18_000, 16_000].map((value, index) => ({ value, coord: 40 + index * 60 }));
  assert.deepEqual(ticksUnderTags(ticks, null, [], 300), []);
  assert.deepEqual(ticksUnderTags(ticks, null, [20_300], 300), [1], "the Chart high's value covers 20K");
  assert.deepEqual(ticksUnderTags(ticks, 16_100, [20_300], 300), [1, 3], "and the price now its own");
  assert.deepEqual(ticksUnderTags(ticks, null, [19_000], 300), [], "a value between two numbers covers neither");
  assert.deepEqual(ticksUnderTags(ticks.slice(0, 1), null, [20_300], 300), [], "one number gives no scale");
});

test("a row that came back while the menu is open stays when its next read fails", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (on: boolean, pending = false) => act(async () => root.render(<TradeLevelSettings on={on} toggle={() => {}} pending={pending} result={null} />));
  const row = () => !!host.querySelector('[role="switch"][aria-label="Whale"]');
  try {
    await show(true);
    assert.equal(row(), false, "unreadable when the menu opened");
    await show(false);
    assert.equal(row(), true, "Reset turned it off");
    await show(true, true);
    await show(true);
    assert.equal(row(), true, "the switch just pressed stays");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("making room for an older buy keeps both trades on a combined pin", () => {
  const bars = [{ x: 60, high: 15, low: 22 }, { x: 80, high: 78, low: 90 }, { x: 100, high: 97, low: 110 }];
  const raw = traderMarks((["buy", "sell"] as const).map(side => ({
    side, value: 80, count: 2, label: "", marks: (side === "buy" ? [60, 80] : [80, 100]).map(x => ({
      value: x === 60 ? 20 : x, timestampMs: x * 60000,
    })),
  })), "1m", new Map(bars.map(({ x }) => [x * 60000, x])), v => v, 130, 320);
  // The name brings the middle buy and sell together. Without it the newest sell hides the middle sell.
  const sides = (marks: SignalMark[]) => positionSignals(marks, bars, 0, 130, 320, false, [
    { left: 50, right: 84, top: 64, bottom: 110 },
  ]).filter(pin => pin.bucket === 80 * 60000).flatMap(pin => pin.fills.map(fill => fill.side)).sort();
  assert.deepEqual(sides(raw.filter(mark => mark.x !== 60)), ["buy", "sell"]);
  assert.deepEqual(sides(raw), ["buy", "sell"]);
});

test("restoring a combined pin past a name counts each trade once", () => {
  const bars = [{ x: 60, high: 50, low: 90 }, { x: 80, high: 10, low: 60 }, { x: 100, high: 60, low: 110 }];
  const raw = traderMarks((["buy", "sell"] as const).map(side => ({
    side, value: 45, count: 1, label: "", marks: (side === "buy" ? [80] : [60, 80, 100]).map(x => ({ value: 45, timestampMs: x * 60000 })),
  })), "1m", new Map(bars.map(({ x }) => [x * 60000, x])), v => v, 130, 320);
  const pins = positionSignals(raw, bars, 0, 130, 320, false, [{ left: 20, right: 90, top: 90, bottom: 110 }]);
  assert.deepEqual(pins.flatMap(pin => pin.fills).sort((a, b) => a.timestampMs - b.timestampMs),
    raw.flatMap(pin => pin.fills).sort((a, b) => a.timestampMs - b.timestampMs));
});

test("two displaced pins restore their shared buy and sell only once", () => {
  const bars = [{ x: 60, high: 100, low: 100 }, { x: 80, high: 95, low: 100 }, { x: 100, high: 0, low: 0 }];
  const raw = traderMarks((["buy", "sell"] as const).map(side => ({
    side, value: 100, count: 2, label: "", marks: (side === "buy" ? [80, 100] : [60, 80]).map(x => ({ value: x === 100 ? 0 : 100, timestampMs: x * 60000 })),
  })), "1m", new Map(bars.map(({ x }) => [x * 60000, x])), v => v, 170, 320);
  const pins = positionSignals(raw, bars, 0, 170, 320, true, [{ left: 70, right: 130, top: 65, bottom: 85 }]);
  assert.deepEqual(pins.filter(pin => pin.bucket === 80 * 60000).map(pin => pin.fills.length), [2]);
});
