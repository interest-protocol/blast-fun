import assert from "node:assert/strict";
import test from "node:test";

import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { DayPressure } from "./coin-flow.ts";
import type { MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { CoinTradeListener, MarketStreamRequest, MarketStreamSubscription, MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act, useMemo } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { useLivePressure } = await import("./use-live-pressure.ts");

const POOLS = ["cetus:0x1"];

/** What the trade block and the Buyers cell are given: dollars on each side and the wallets behind them. */
const Reading = ({ pressure }: Readonly<{ pressure: DayPressure | null }>) => pressure && <output data-share={pressure.bought / (pressure.bought + pressure.sold) * 100}
  data-up-to={pressure.upTo} data-buyers={pressure.buyers ?? ""} data-sellers={pressure.sellers ?? ""}>Buying ${pressure.bought}, ${pressure.sold} Selling</output>;

const activity = (to_ms: number, bought: string, sold: string) =>
  ({ bought: [{ usd: bought }], sold: [{ usd: sold }], buyers: 3, sellers: 2, window: "24h", to_ms }) as unknown as HomeCoin["activity"];

test("the split moves with each trade the stream brings, and opens no stream of its own", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const observed = new Map<string, CoinTradeListener>();
  t.mock.method(MarketStreamHub.prototype, "observe", (coin: string, listener: CoinTradeListener) => {
    observed.set(coin, listener);
    listener.live(true, new Map(), false, -1);
    return () => observed.delete(coin);
  });
  // A listed coin's trades come from the tape the page holds already.
  const subscribe = t.mock.method(MarketStreamHub.prototype, "subscribe", ({ pools, swapCoin, listener }: MarketStreamRequest) => {
    assert.deepEqual([pools.length, typeof swapCoin], [0, "string"], "no stream of its own");
    listener.coinTape!([], null, { fromCheckpoint: 0, throughCheckpoint: 0 });
    listener.state("live");
    observed.set(swapCoin!, { live: () => {}, trade: ({ trade }) => listener.coinTape!([
      { cursor: trade.cursor, venue: "cetus", pool_id: "0x1", side: trade.side, usd_value: trade.volumeUsd, timestamp_ms: trade.timestampMs } as unknown as MarketCoinSwap,
    ], null, { fromCheckpoint: 0, throughCheckpoint: 0 }) });
    return { stop: () => observed.delete(swapCoin!) } as unknown as MarketStreamSubscription;
  });
  // The chain clock of these reads, which the page holds them against.
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    assert.equal(observed.size, 0, "it stops following when the page goes");
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  type Source = { coin: string; read: HomeCoin["activity"]; stats?: LiveCoinStats | null; listed?: boolean; through?: number; covered?: number; missing?: boolean };
  const Bar = ({ coin, read, stats = null, listed, through, covered = 0, missing }: Readonly<Source>) => {
    const row = useMemo(() => ({
      activity: read, live_inputs: { price_checkpoint: 900 },
      dex_swaps: through === undefined ? undefined : { market_checkpoint: through, to_ms: read.to_ms, count: 40 },
    }) as unknown as HomeCoin, [read, through]);
    const { pressure, buyers } = useLivePressure({ coinType: coin, coin: missing ? null : row, stats, pools: listed ? POOLS : null, covered });
    return <div data-buyers={buyers ?? "waiting"}><Reading pressure={pressure} /></div>;
  };
  const show = (coin: string, read: HomeCoin["activity"], stats?: LiveCoinStats, options?: Partial<Source>) =>
    act(async () => root.render(<Bar coin={coin} read={read} stats={stats} {...options} />));
  const nextFrame = () => new Promise((done) => requestAnimationFrame(done));
  const tell = (coin: string, cursor: string, timestampMs: number, side: "buy" | "sell", volumeUsd: string | null, checkpoint = 1, kind = "buy") =>
    observed.get(coin)!.trade({ poolKey: "p", checkpoint, summary: null, trade: { kind, cursor, timestampMs, side, volumeUsd, trader: "0x1" } } as unknown as MarketTrade);
  const land = (...trade: Parameters<typeof tell>) => act(async () => { tell(...trade); await nextFrame(); });
  const buyerCell = () => container.firstElementChild?.getAttribute("data-buyers");
  const wallets = () => { const { buyers, sellers } = container.querySelector("output")!.dataset; return [buyers, sellers]; };
  const share = () => container.querySelector("output")!.getAttribute("data-share");

  await show("0x1::a::A", activity(100, "50", "50"));
  assert.equal(share(), "50");
  await land("0x1::a::A", "1", 110, "buy", "100");
  assert.equal(share(), "75");
  assert.deepEqual(wallets(), ["", "2"], "only the newly active side waits for its wallet count");
  await land("0x1::a::A", "1", 110, "buy", "100");
  assert.equal(share(), "75", "a trade told twice counts once");
  assert.deepEqual(wallets(), ["", "2"]);
  await land("0x1::a::A", "2", 120, "sell", null);
  assert.equal(share(), "75", "a trade without a price adds none");
  await land("0x1::a::A", "3", 130, "sell", "100");
  assert.equal(share(), "50");
  await show("0x1::a::A", activity(130, "150", "150"), undefined, { covered: 1 });
  assert.deepEqual(wallets(), ["3", "2"], "a fresh snapshot restores both counts");
  assert.match(container.textContent ?? "", /Buying \$150/, "the next read holds those trades already");
  await land("0x1::a::A", "4", 125, "buy", "300", 101);
  assert.equal(share(), "50", "one from before the read's clock may be in it already");
  await land("0x1::a::A", "5", 140, "buy", "300", 102, "opening_round_fill");
  assert.equal(share(), "50", "an opening round's fill is no trade of its own");

  // 60 seconds at 40 trades a second: none is dropped, and the bar is drawn once a frame.
  await show("0x1::b::B", activity(100, "0", "2400"));
  await act(async () => {
    for (let index = 0; index < 2_400; index++) tell("0x1::b::B", `b${index}`, 101 + index * 25, "buy", "1");
    await nextFrame();
  });
  assert.equal(share(), "50", "another coin starts from its own read");
  // A tab back after an hour: until its next read lands the old window is not passed off as this one.
  await land("0x1::b::B", "late", 3_600_000, "buy", "1");
  assert.equal(container.querySelector("output"), null);
  now = 3_600_001;
  await show("0x1::b::B", activity(3_600_001, "10", "30"));
  assert.equal(share(), "25");

  // The coin's own frame counts the window through its checkpoint, and each trade after it moves the bar at once.
  const day = { buyers: 4, sellers: 1, boughtUsd: "50", soldUsd: "50" };
  const frame = (checkpoint: number, window: object) => ({ checkpoint, asOfMs: 3_600_002, lifecycle: "live", windows: { "24h": window } }) as unknown as LiveCoinStats;
  const read = activity(3_600_001, "10", "30");
  await show("0x1::b::B", read, frame(500, day));
  assert.equal(share(), "50");
  await land("0x1::b::B", "f1", 3_600_003, "buy", "100", 501);
  assert.equal(share(), "75");
  await land("0x1::b::B", "f2", 3_600_003, "sell", "100", 502);
  assert.equal(share(), "50");
  await show("0x1::b::B", read, frame(501, { ...day, boughtUsd: "150" }));
  assert.equal(share(), "50", "the frame has the buy now, and the sell is still added");
  await show("0x1::b::B", read, frame(502, { ...day, boughtUsd: "150", soldUsd: "150" }));
  assert.equal(share(), "50");
  await show("0x1::b::B", read, frame(503, { ...day, boughtUsd: null, soldUsd: null }));
  // Home's $10 and $30, with the $100 on each side that the frame had counted.
  assert.equal(Math.round(Number(share())), 46, "a frame that stops saying it loses no trade");
  // Home's read fails for longer than a trade is kept: only what the frame counts leaves.
  const later = 3_600_001 + 600_000;
  await show("0x1::d::D", read, frame(600, day));
  await land("0x1::d::D", "g1", 3_600_002, "buy", "1", 599);
  await show("0x1::d::D", read, { ...frame(601, day), asOfMs: later } as LiveCoinStats);
  await land("0x1::d::D", "g2", later, "buy", "100", 602);
  assert.equal(share(), "75");
  await land("0x1::d::D", "g3", later + 2, "sell", "100", 603);
  assert.equal(share(), "50");
  const id = "0x1::e::E";
  const waiting = { ...activity(later, "100", "100"), latest_ms: later - 3, buyers: 2 };
  await show(id, waiting);
  assert.equal(buyerCell(), "2");
  await land(id, "C", later + 1, "buy", "100", 701);
  assert.equal(buyerCell(), "waiting");
  await show(id, { ...waiting, to_ms: later + 5 });
  assert.equal(Math.round(Number(share())), 67, "a newer clock with an older last trade cannot erase C");
  const migrated = { ...frame(701, { ...day, boughtUsd: "200", soldUsd: "100" }), lifecycle: "migrated", asOfMs: later + 1 } as LiveCoinStats;
  await show(id, waiting, migrated);
  assert.equal(buyerCell(), "waiting");
  assert.equal(wallets()[0], "", "a newer pool frame cannot use stale Home or curve-only counts");
  await land(id, "A", later + 2, "buy", "100", 702);
  await land(id, "A", later + 2, "buy", "100", 702);
  assert.equal(share(), "75");
  assert.equal(buyerCell(), "waiting");
  const caughtUp = { ...activity(later + 10, "300", "100"), latest_ms: later + 2 };
  const current = { ...migrated, checkpoint: 702, asOfMs: later + 2,
    windows: { "24h": { ...day, boughtUsd: "300", soldUsd: "100" } } } as LiveCoinStats;
  const checkBuyerCoverage = async () => {
    for (const retained of [migrated, current]) {
      for (const through of [701, undefined]) {
        await show(id, { ...waiting, to_ms: later + 5, latest_ms: later + 2 }, retained, { through, covered: 701 });
        assert.equal(buyerCell(), "waiting", "Home has not confirmed the returning buyer yet");
        assert.equal(share(), "75");
      }
    }
    for (const retained of [migrated, current]) {
      for (const through of [702, undefined]) {
        await show(id, caughtUp, retained, { through, covered: through === undefined ? 702 : 700 });
        assert.equal(buyerCell(), "3", "Home confirms all buyers even with the dollar frame mounted");
        assert.equal(share(), "75");
      }
      await show(id, caughtUp, retained, { missing: true, covered: 702 });
      assert.equal(buyerCell(), "waiting", "the curve count alone cannot describe all venues");
      assert.equal(share(), "75");
    }
  };
  await checkBuyerCoverage();
  await show(id, caughtUp, undefined, { covered: 702 });
  assert.equal(share(), "75");
  assert.equal(wallets()[0], "3");
  assert.equal(buyerCell(), "3");
  const checkRollingDay = async (retained: LiveCoinStats | undefined, through?: number) => {
    const coin = `roll-${retained?.checkpoint}-${through}`;
    await show(coin, waiting, retained, { covered: 700 });
    await land(coin, "C", later + 1, "buy", "100", 701);
    await land(coin, "A", later + 2, "buy", "100", 702);
    await land(coin, "sale", later + 11, "sell", "250", 703);
    const refreshed = { ...caughtUp, sold: [], sellers: 0 };
    await show(coin, refreshed, retained, { covered: 702, through });
    await land(coin, "sale", later + 11, "sell", "250", 703);
    assert.match(container.textContent ?? "", /Buying \$300/);
    assert.match(container.textContent ?? "", /\$250 Selling/, "the older sale rolled out before the newer sale arrived");
    assert.equal(Math.round(Number(share())), 55);
    assert.equal(buyerCell(), "3", "a sale after the cutoff cannot delay confirmed buyer counts");
    await land(coin, "late buy", later + 12, "buy", "200", 704);
    assert.equal(buyerCell(), "waiting", "the later buyer is not yet confirmed");
    assert.match(container.textContent ?? "", /Buying \$500/);
    assert.match(container.textContent ?? "", /\$250 Selling/, "a later buy must not restore the retired sale");
    assert.equal(Math.round(Number(share())), 67);
  };
  const checkRollingFrames = async () => {
    for (const retained of [undefined, migrated, current]) {
      await checkRollingDay(retained);
      await checkRollingDay(retained, 702);
    }
  };
  await checkRollingFrames();
  const listedId = "0x1::listed::L";
  const unsplit = { ...read, to_ms: later, bought: [], sold: [], buyers: 0, sellers: 0 };
  await show(listedId, unsplit, undefined, { listed: true });
  await land(listedId, "801:0:0:0", later + 1, "buy", "0.55", 801);
  const unsupported = container.querySelector("output")?.getAttribute("data-share");
  await show(listedId, unsplit, { ...migrated, windows: { ...migrated.windows,
    "24h": { ...migrated.windows["24h"]!, boughtUsd: "0", soldUsd: "0" } } }, { listed: true });
  assert.equal(container.querySelector("output"), null);
  for (const side of ["buy", "sell"] as const) {
    for (const usd of [null, "0.00"]) {
      const coin = `listed-${side}-${usd}`;
      const partial = { ...unsplit, [side === "buy" ? "bought" : "sold"]: [{ usd, usd_complete: false }] };
      await show(coin, partial, undefined, { listed: true });
      await land(coin, "801:0:0:0", later + 1, side, "0.55", 801);
      assert.equal(container.querySelectorAll("output").length, 0, "unpriced activity cannot anchor a day of dollars");
    }
  }
  const pool = "0x1::pool::P";
  await show(pool, waiting, undefined, { through: 800 });
  await land(pool, "new", later + 1, "buy", "100", 801);
  const readings = [];
  for (const latest_ms of [later + 1, later + 3]) {
    await show(pool, { ...waiting, to_ms: later + 4, latest_ms }, undefined, { through: 800 });
    await land(pool, "new", later + 1, "buy", "100", 801);
    assert.equal(buyerCell(), "waiting");
    readings.push(Math.round(Number(share())));
  }
  await show(pool, { ...activity(later + 5, "200", "100"), latest_ms: later + 3 }, undefined, { through: 801 });
  readings.push(Math.round(Number(share())));
  assert.deepEqual({ unsupported, readings }, { unsupported: undefined, readings: [67, 67, 67] });
  assert.equal(wallets()[0], "3");
  for (const through of [800, undefined]) {
    const coin = "unbounded-" + through;
    await show(coin, waiting, undefined, { through });
    await land(coin, "C", later + 1, "buy", "100", 801);
    for (const latest_ms of [later + 1, later + 3]) {
      await show(coin, { ...waiting, to_ms: later + 4, latest_ms }, undefined, { covered: 800 });
      await land(coin, "C", later + 1, "buy", "100", 801);
      assert.equal(Math.round(Number(share())), 67);
      assert.equal(buyerCell(), "waiting");
    }
    await show(coin, { ...activity(later + 5, "200", "100"), latest_ms: later + 3 }, undefined, { covered: 801 });
    assert.equal(Math.round(Number(share())), 67);
    assert.equal(buyerCell(), "3");
  }
  await show(pool, waiting, migrated, { missing: true });
  assert.equal(buyerCell(), "waiting", "without Home a migrated frame cannot name pool buyers");
  await show("0x1::launch::C", unsplit);
  await land("0x1::launch::C", "first", later + 1, "buy", "0.55", 801);
  assert.equal(share(), "100", "an empty launch can still receive its first buy");
  const empty = { ...day, boughtUsd: "0", soldUsd: "0" };
  await show("0x1::b::B", read, frame(502, empty));
  assert.equal(container.querySelector("output"), null, "a window the frame says is empty is not filled from an older read");
  // The stream begins again after the read: what lies between was not heard, so the read ends where it was counted.
  const gap = "0x1::gap::G";
  now = later + 1;
  await show(gap, activity(later, "50", "50"), undefined, { covered: 700 });
  await land(gap, "a", later + 1, "buy", "100", 701);
  assert.equal(share(), "75");
  const bar = () => { const { share: at, upTo } = container.querySelector("output")!.dataset; return [at, upTo]; };
  await act(async () => observed.get(gap)!.live(true, new Map(), false, 705));
  await land(gap, "b", later + 2, "sell", "900", 706);
  assert.deepEqual(bar(), ["50", undefined]);
  now = later + 170_000;
  await show(gap, activity(later, "50", "50"), undefined, { covered: 700 });
  assert.deepEqual(bar(), ["50", String(later)], "and says when, once that is some time ago");
  await show(gap, activity(later + 160_000, "150", "50"), undefined, { covered: 706 });
  assert.deepEqual(bar(), ["75", undefined], "the next read reaches the stream again");
  assert.equal(subscribe.mock.callCount(), 5, "the five listed coins alone");
});
