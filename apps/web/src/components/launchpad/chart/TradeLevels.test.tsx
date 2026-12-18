import { spacedMarks } from "../../charts/kline/trader-marks.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { MarketStreamListener, MarketTrade } from "../market-stream-hub.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { levelTape, withLevelHistory, tradeLevels, type Trade } from "../../charts/kline/trade-levels.ts";

installTestDom();
const { act, useContext } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChartLevels } = await import("../../charts/kline/chart-coin.ts");
const { keyLevelName, keyNameBoxes, labelStart, levelLabels, nameBlocks } = await import("../../charts/kline/level-study.ts");
const { levelStream } = await import("./level-stream.ts");
const { useTradeLevels } = await import("./use-trade-levels.ts");
const { TradeLevelSettings } = await import("../../blast-ui/blocks/coin/TradeLevelSettings.tsx");
const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");

const native = { quoteDecimals: 9, memeDecimals: 6, marketCap: false };
const buy = (cursor: string, quoteAmount: bigint, memeAmount = 1n): Trade => ({ cursor, kind: "buy", price: "1", side: "buy", quoteAmount, memeAmount });
const sell = (cursor: string, quote: bigint): Trade => ({ ...buy(cursor, quote), side: "sell" });

test("large trades rank each side in quote units, weight by token quantity and use the exact chart scale", () => {
  const tape = [buy("a", 9_000n, 3n), buy("b", 7_000n), ...Array.from({ length: 19 }, (_, i) => buy(String(i), 4_000n)),
    sell("s1", 1_000n), sell("s2", 3_000n), sell("s3", 90n)];
  assert.deepEqual(tradeLevels(tape, native).levels.map(level => [level.side, level.count, level.value]), [["buy", 3, 4], ["sell", 2, 2]]);
  assert.deepEqual(tradeLevels(tape, { ...native, quoteUsd: "2.5" }).levels.map(l => l.value), [10, 5]);
  assert.deepEqual(tradeLevels(tape, { ...native, quoteUsd: "2500", marketCap: true }).levels.map(l => l.value), [10000, 5000]);
  assert.equal(tradeLevels(tape, { ...native, memeDecimals: null }).levels.length, 0);
});

test("omit a lone side, duplicate positions, alternate routing legs, zero amounts and fills outside the window", () => {
  const tape = [sell("s", 90n), sell("s", 90n), sell("z", 0n), buy("b", 90n, 0n), { ...sell("alt", 20n), coinSwapAlternate: true as const },
    ...Array.from({ length: 99 }, (_, i) => buy(String(i), 2000n)), sell("old", 50_000n), buy("old2", 60_000n)];
  assert.deepEqual(tradeLevels(tape, native), { sample: 100, levels: [{ side: "buy", count: 10, value: 2, label: "2" }] });
  assert.equal(tradeLevels([buy("a", 3n), sell("b", 1n)], native).levels.length, 0);
});

test("hidden tiny swaps roll the whole window forward and a replay never displaces a trade", () => {
  const history = [buy("2:0:0:0", 9000n), buy("1:0:0:0", 9000n)];
  let live: readonly Trade[] = [];
  for (let i = 3; i <= 102; i++) live = levelTape(live, buy(i + ":0:0:0", 1n));
  assert.equal(levelTape(live, live[0]), live);
  assert.equal(tradeLevels(withLevelHistory(history, 2, live), native).levels[0].value, .001);
  assert.deepEqual(withLevelHistory(history, 102, live), history);
  assert.equal(levelTape(live, buy("103:0:0:0", 10n)).length, 100);
});

test("opening allocations cannot count again alongside their pot buy, nor can a fill without a price", () => {
  const pot = { ...buy("a", 9000n), kind: "opening_round_buy" };
  const allocation = { ...buy("b", 9000n), kind: "opening_round_fill" };
  const unpriced = { ...buy("c", 9000n), price: null };
  const tape = [pot, allocation, unpriced, buy("d", 3000n)];
  assert.equal(tradeLevels(tape, native).levels[0].value, 6);
  assert.deepEqual(levelTape([pot], allocation), [pot]);
  assert.deepEqual(levelTape([pot], unpriced), [pot]);
});

test("the labels separate at identical levels without moving the price or clamping offscreen lines", () => {
  const pair = tradeLevels([buy("b", 1000n), buy("c", 1000n), sell("s", 1000n), sell("t", 1000n)], native).levels;
  const [a, b] = levelLabels(pair, () => 101, 190);
  assert.equal(a.y, b.y);
  assert.ok(b.center - a.center >= 20);
  assert.deepEqual(levelLabels(pair, () => -1, 190), []);
  assert.ok(labelStart(240, 90, [17, 69, 81], 5) > 81);
});

test("a key level's name is blocked space, so an average's label starts after it on the same row", () => {
  const names = [{ value: 100, label: "ATH", text: "$21K" }, { value: 50, label: "Your entry", text: "$8.6K" }];
  const pixel = (value: number) => 300 - value * 2;
  const boxes = keyNameBoxes(names, pixel, 300, text => text.length * 6);
  // ATH's line at y 100: its name sits just over it, from the left edge.
  assert.deepEqual(boxes[0], { top: 85, bottom: 97, right: 22 });
  const blocked = nameBlocks(boxes, 95);
  assert.ok(Math.max(...blocked) === 22 && Math.min(...blocked) === 0);
  assert.ok(labelStart(400, 90, blocked, 4) > 22, "the label starts past the name");
  assert.deepEqual(nameBlocks(boxes, 150), [], "a label on another row is not blocked");
  // A level beyond the view is named at the edge with its value; that whole text is the box.
  assert.equal(keyLevelName(-10, 300, { label: "ATH", value: "$21K" }).text, "ATH $21K ↑");
  assert.deepEqual(keyNameBoxes([{ value: 200, label: "ATH", text: "$21K" }], pixel, 300, text => text.length * 6)[0], { top: 4, bottom: 16, right: 4 + 60 });
});

test("averages lead the display: on until the viewer turns them off", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  const read = () => host.querySelector("output")?.textContent;
  function Probe() {
    return <output>{String(useTradeLevels({ ...native, expected: null, pool: "blast_curve:0x1" })?.averages.on)}</output>;
  }
  try {
    for (const key of ["average-levels", "large-trades"]) localStorage.removeItem("blast.coin-chart." + key);
    await act(async () => root.render(withQueryClient(client, <Probe />)));
    assert.equal(read(), "true", "a first visit shows averages");
    await act(async () => root.unmount());
    localStorage.setItem("blast.coin-chart.average-levels", "off");
    const again = createRoot(host);
    await act(async () => again.render(withQueryClient(client, <Probe />)));
    assert.equal(read(), "false", "a viewer's off is kept");
    await act(async () => again.unmount());
  } finally {
    localStorage.removeItem("blast.coin-chart.average-levels");
    client.clear();
    host.remove();
  }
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
  listener.state("reconnecting");
  assert.equal(stream.snapshot().live, false);
  listener.fence?.(pool, 19, { lastEvent: 18 });
  listener.state("live");
  assert.equal(stream.snapshot().through, 19);
  assert.deepEqual(withLevelHistory([], 19, stream.snapshot().trades), []);
  unsubscribe();
  assert.equal(stop, 1);
});

function Study({ pool, priced = true }: Readonly<{ pool: string; priced?: boolean }>) {
  const levels = useTradeLevels({ ...native, memeDecimals: priced ? native.memeDecimals : null, expected: null, pool });
  return levels && <ChartLevels value={levels.result?.levels ?? null}><TradeLevelSettings {...levels} /><Values /></ChartLevels>;
}

function Values() {
  return <output>{useContext(ChartLevels)?.map(level => level.side).join(",")}</output>;
}

test("opt in once, read the routed history and clear the study with the same switch", async () => {
  const page = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
  const pool = page.trades[0].pool_key;
  const previous = globalThis.fetch;
  const paths: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  globalThis.fetch = async input => {
    const path = String(input);
    const provenance = { ...page.provenance, observed_ms: Date.now(), timestamp_ms: Date.now(), lag_ms: 0 };
    if (path.endsWith("/status")) return Response.json({ provenance });
    paths.push(path);
    return Response.json({ ...page, provenance });
  };
  try {
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} />)));
    const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
    assert.equal(paths.length, 0);
    await act(async () => toggle.click());
    await act(async () => settleQueries(client));
    assert.deepEqual(paths, ["/api/launchpad/market/pools/" + pool.replace(":", "/") + "/trades?limit=100"]);
    assert.equal(host.querySelector("output")?.textContent, "buy,sell", host.textContent ?? "");
    assert.match(toggle.getAttribute("aria-description") ?? "", /Avg buy .*\(\d+ trades\).*Last \d+ trades/);
    await act(async () => root.render(withQueryClient(client, <Study pool={pool} priced={false} />)));
    assert.match(toggle.getAttribute("aria-description") ?? "", /Averages unavailable/);
    assert.doesNotMatch(toggle.getAttribute("aria-description") ?? "", /No qualifying|Last 0/);
    await act(async () => toggle.click());
    assert.equal(host.querySelector("output")?.textContent, "");
    assert.equal(localStorage.getItem("blast.coin-chart.large-trades"), "off");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    client.clear();
    host.remove();
  }
});

const { traderLevels } = await import("./trader-groups.ts");
const { traderMarks, positionSignals } = await import("../../charts/kline/trader-marks.ts");
const quote = "0x" + "2".padStart(64, "0") + "::sui::SUI";
const coin = "0x" + "9".repeat(64) + "::orb::ORB";
const flow = { venue: "blast_curve", quote, side: "buy", amount: "3", quoteAmount: "9000", fills: 3 } as const;
const cohort = {
  wallets: 2,
  totals: [flow, { ...flow, venue: "cetus", amount: "1", quoteAmount: "7000", fills: 1 },
    { ...flow, quote: coin }, { ...flow, side: "sell" as const, amount: "0" }],
  recent: [{ ...flow, timestampMs: 120001 }, { ...flow, timestampMs: 190001 }],
};

test("profitable groups share the candle valuation and follow the selected venues and quote", () => {
  const market = { ...native, quoteType: quote, curve: true, venue: "cetus" };
  const smart = traderLevels(cohort, "Smart", market, true);
  assert.deepEqual(smart.map(l => [l.value, l.side, l.count]), [[4, "buy", 4]]);
  const top = traderLevels(cohort, "Top 10%", { ...market, curve: false }, false);
  assert.deepEqual(top.map(l => [l.value, l.count, l.marks]), [[7, 1, []]]);
  assert.deepEqual(traderLevels(cohort, "Smart", native, true), []);
  const merged = [...smart, ...traderLevels(cohort, "Top 10%", market, true)];
  const labels = levelLabels(merged, () => 10, 300);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].both, true);
  const marks = traderMarks(merged, "1m", new Map([[120000, 77]]), value => value * 40, 300, 240);
  assert.deepEqual(marks, [{ x: 77, y: 120, side: "buy", smart: true, top: true, bucket: 120000, fills: [
    { group: "Top Traders", side: "buy", timestampMs: 120001, trader: undefined },
    { group: "Smart Money", side: "buy", timestampMs: 120001, trader: undefined },
  ] }]);
});

test("the newest visible candle keeps its only matching trade while clipped and missing candles stay empty", () => {
  const trade = { side: "buy" as const, label: "buy", count: 1, value: 42, marks: [{ value: 42, timestampMs: 120001 }] };
  const draw = (x: number) => traderMarks([trade], "1m", new Map([[60000, 50], [120000, x]]), v => v, 160, 320);
  assert.deepEqual(draw(310).map(({ x, y }) => [x, y]), [[310, 42]]);
  assert.equal(draw(319).length, 1);
  assert.deepEqual(draw(321), []);
  const shared = traderMarks([trade, { ...trade, group: "Smart" }], "1m", new Map([[120000, 180]]), v => v, 160, 320);
  assert.deepEqual(shared.map(mark => [mark.smart, mark.large]), [[true, true]]);
  assert.deepEqual(traderMarks([trade], "1m", new Map([[60000, 50]]), v => v, 160, 320), []);
});

test("short plots retain all lines and distinguish opposite trades at the same price", () => {
  const levels = Array.from({ length: 6 }, (_, value) => ({ side: "buy" as const, value, label: "buy", count: 2 }));
  for (const height of [79, 157]) {
    const labels = levelLabels(levels, n => 40 + n, height);
    assert.deepEqual(labels.map(l => l.y), [40, 41, 42, 43, 44, 45]);
    assert.ok(labels.some(l => l.center > 0) && labels.every(l => l.center <= height - 11));
  }
  const trade = { ...levels[0], group: "Smart" as const, marks: [{ value: 42, timestampMs: 120001 }] };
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
  const market = { ...native, quoteType: quote, curve: true, venue: "cetus" };
  const smart = traderLevels(cohort, "Smart", market, true);
  const top = traderLevels(cohort, "Top 10%", market, true);
  const bars = [{ x: 65, high: 68, low: 72 }, { x: 112, high: 70, low: 74 }];
  const positions = new Map([[120000, 65], [180000, 112]]);
  for (const focus of [false, true]) {
    const levels = [...smart, ...top.map(level => ({ ...level, dim: focus }))];
    const raw = traderMarks(levels, "1m", positions, () => 70, 180, 240);
    const marks = positionSignals(raw, bars, 32, 180, 240);
    assert.deepEqual(marks.map(mark => mark.fills.length), [2, 2]);
    assert.deepEqual(marks.map(mark => mark.fills[0].group), [focus ? "Smart Money" : "Top Traders", "Smart Money"]);
    assert.deepEqual(marks.map(mark => mark.fills[0].timestampMs), [190001, 120001]);
  }
});

test("phone touch targets can stagger a missing group without moving it to another candle", () => {
  const market = { ...native, quoteType: quote, curve: true, venue: "cetus" };
  const smart = traderLevels({ ...cohort, recent: cohort.recent.slice(0, 1) }, "Smart", market, true);
  const top = traderLevels({ ...cohort, recent: cohort.recent.slice(1) }, "Top 10%", market, true);
  const bars = [{ x: 65, high: 68, low: 72 }, { x: 96, high: 70, low: 74 }];
  const raw = traderMarks([...smart, ...top], "1m", new Map([[120000, 65], [180000, 96]]), () => 70, 180, 240);
  const marks = positionSignals(raw, bars, 32, 180, 240, true);
  assert.deepEqual(marks.map(mark => mark.x).sort(), [65, 96]);
  assert.ok(Math.abs(marks[0].y - marks[1].y) >= 44);
  assert.equal(marks.find(mark => mark.stem)?.stem, 72);
});

test("phone signals keep both sides of one group and the full tap area at either edge", () => {
  const trade = { side: "buy" as const, label: "buy", group: "Smart" as const, count: 1, value: 42, marks: [{ value: 42, timestampMs: 120001 }] };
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

test("repeated buys cannot exhaust the pin budget before an older sell", () => {
  const bars = Array.from({ length: 28 }, (_, i) => ({ x: 24 + i * 36, high: 100, low: 105 }));
  const levels = bars.map((_, i) => ({
    side: i ? "buy" as const : "sell" as const, label: "trade", group: "Smart" as const,
    count: 1, value: 42, marks: [{ value: 42, timestampMs: (i + 1) * 60000 }],
  }));
  const positions = new Map(bars.map((bar, i) => [(i + 1) * 60000, bar.x]));
  const raw = traderMarks(levels, "1m", positions, () => 100, 220, 1024);
  const pins = positionSignals(raw, bars, 32, 220, 1024);
  assert.equal(pins.length, 24);
  assert.ok(pins.some(pin => pin.side === "sell" && pin.x === 24));
});

test("six nearby prices keep distinct labels inside the mobile plot", () => {
  const levels = Array.from({ length: 6 }, (_, index) => ({ side: "buy" as const, value: index, label: "buy", count: 2 }));
  for (const y of [0, 130, 219]) {
    const labels = levelLabels(levels, () => y, 220);
    assert.equal(labels.length, 6);
    assert.ok(labels[0].center >= 43 && labels[5].center <= 209);
    assert.ok(labels.every((row, i) => row.y === y && (!i || row.center - labels[i - 1].center >= 23)));
  }
});

function WalletStudy({ asset, info }: { asset: string; info: boolean }) {
  const settings = useTradeLevels({ ...native, quoteType: quote, curve: true, coin: asset, expected: null, pool: "pool" });
  return settings && <><TradeLevelSettings {...settings} info={info} />{settings.groups && <TradeLevelSettings {...settings} info={info} display />}</>;
}

test("wallet groups switch independently, share one request, and clear between coins", async () => {
  const previous = globalThis.fetch;
  const paths: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  globalThis.fetch = async input => {
    paths.push(String(input));
    return Response.json({ levels: { coin, profitable: 12, smart: cohort, top: cohort } });
  };
  const render = (asset: string, info = false) => act(async () => root.render(withQueryClient(client, <WalletStudy asset={asset} info={info} />)));
  const toggle = async (label: string) => {
    const sw = host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="' + label + '"]')!;
    await act(async () => sw.click());
    await act(async () => settleQueries(client));
  };
  try {
    await render(coin);
    await act(async () => settleQueries(client));
    assert.equal(host.querySelector('[aria-label="Smart Money"]')?.getAttribute("aria-checked"), "true");
    await toggle("Top Traders");
    await toggle("Top Traders");
    assert.deepEqual(paths, ["/api/social/home/smart-money?coin=" + encodeURIComponent(coin) + "&levels=1"]);
    assert.doesNotMatch(host.textContent ?? "", /Avg buy|Profitable|wallets/);
    await render(coin, true);
    assert.equal(host.textContent?.match(/Avg buy/g)?.length, 2);
    assert.equal(host.querySelector('[role="switch"]'), null);
    await render(coin);
    await toggle("Trade markers");
    await toggle("Trade markers");
    await toggle("Smart Money");
    await render(coin, true);
    assert.equal(host.textContent?.match(/Avg buy/g)?.length, 1);
    assert.equal(localStorage.getItem("blast.coin-chart.top-traders"), "on");
    assert.equal(localStorage.getItem("blast.coin-chart.smart-money"), "off");
    await render(quote, true);
    assert.doesNotMatch(host.textContent ?? "", /Avg buy/);
    await render(quote);
    await toggle("Top Traders");
    assert.equal(host.querySelector('[aria-label="Trade markers"]')?.getAttribute("aria-checked"), "true");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    client.clear();
    host.remove();
    for (const name of ["top-traders", "smart-money", "trader-marks"]) localStorage.removeItem("blast.coin-chart." + name);
  }
});

test("screen-space collisions prefer recent fills and restore detail on zoom", () => {
  const marks = [10, 11, 12, 40].map(x => ({ x, y: 80, top: false, smart: true, side: "buy" as const }));
  assert.deepEqual(spacedMarks(marks, 10).map(mark => mark.x), [40, 12]);
  assert.equal(spacedMarks(marks.map(mark => ({ ...mark, x: mark.x * 30 })), 10).length, 4);
  assert.equal(spacedMarks(marks, 1)[0]?.x, 40);
});

test("the newest fill cannot crowd out another group's only visible trade when both fit", () => {
  const smart = { x: 90, y: 80, top: false, smart: true, side: "buy" as const };
  const top = { ...smart, x: 100, top: true, smart: false };
  const older = { ...top, x: 40 };
  assert.deepEqual(spacedMarks([older, smart, top], 2), [smart, older]);
  assert.deepEqual(spacedMarks([{ ...smart, dim: true }, top], 2), [top]);
  const dimmed = [older, smart, top].map(mark => ({ ...mark, dim: true }));
  assert.deepEqual(spacedMarks(dimmed, 2).map(mark => mark.x), [90, 40]);
});

test("crowded groups retry older fills before dropping a group", () => {
  const smart = { x: 90, y: 80, top: false, smart: true, side: "buy" as const };
  const top = { ...smart, x: 100, top: true, smart: false };
  const earlier = { ...smart, x: 40 };
  const marks = [smart, earlier, top, { ...top, x: 80 }];
  assert.deepEqual(spacedMarks(marks, 2), [top, earlier]);
  const large = { ...top, top: false, large: true, x: 110 };
  // Large at 110 blocks the newest Top fill, which would otherwise block Smart at 90.
  assert.deepEqual(spacedMarks([...marks, large], 3).map(mark => mark.x), [110, 80, 40]);
  assert.deepEqual(spacedMarks([top, smart, { ...top, x: 80 }, { ...top, x: 100, y: 90 }, earlier], 2), [earlier, top]);
});

test("large trade markers use individual fills and never change the weighted level", () => {
  const tape = [{ ...buy("a", 1000n), timestampMs: 42 }, { ...buy("b", 3000n), timestampMs: 43 }];
  const [line] = tradeLevels(tape, { ...native, showMarks: true }).levels;
  assert.equal(line?.value, 2);
  assert.deepEqual(line.marks, [{ timestampMs: 43, value: 3, quote: 3000n, meme: 1n }, { timestampMs: 42, value: 1, quote: 1000n, meme: 1n }], "each fill keeps its exact amounts for the tooltip");
  assert.equal(tradeLevels(tape, native).levels[0]?.marks, undefined);
  const trader = "0x" + "3".repeat(64);
  const enriched = tradeLevels([{ ...tape[0], trader }, tape[1]], { ...native, showMarks: true });
  assert.deepEqual(enriched.levels[0]?.marks?.map(mark => mark.trader), [undefined, trader]);
});
