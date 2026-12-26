import { pnlFigure } from "./pnl-model.ts";
import { signedPct, tradeMarks, valueAt, type PnlReplay, type ReplayPoint } from "./pnl-replay.ts";

const HOUR = 3_600_000;
const END = Date.UTC(2026, 11, 17, 15);

/** A seeded walk, so stories and recordings show the same picture every time. */
function walk(seed: number, steps: number, from: number, drift: number, swing: number) {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: number[] = [];
  let v = from;
  for (let i = 0; i < steps; i++) {
    v = Math.max(from * 0.3, v * (1 + drift + (rand() - 0.5) * swing));
    out.push(v);
  }
  return out;
}

type ReplayTrade = Readonly<{ at: number; side: "buy" | "sell"; usd: number }>;

/**
 * One coin's position along its market-cap line. A buy of $u at market cap M takes u / M of the supply, so the
 * holding's worth at any later cap is that share times the cap: no token amounts or decimals are needed.
 */
function tradeLine(caps: readonly Readonly<{ at: number; value: number }>[], trades: readonly ReplayTrade[]) {
  const times = [...new Set([...caps.map(c => c.at), ...trades.map(t => t.at)])].sort((a, b) => a - b);
  const capAt = (at: number) => valueAt(caps.map(c => ({ ...c, pnl: 0, pct: null })), at);
  const queue = [...trades].sort((a, b) => a.at - b.at);
  let share = 0, basis = 0, realized = 0, invested = 0, bought = 0;
  const line: ReplayPoint[] = [];
  for (const at of times.filter(t => t >= (queue[0]?.at ?? 0))) {
    const value = capAt(at);
    while (queue[0] && queue[0].at <= at) {
      const trade = queue.shift()!;
      const cap = capAt(trade.at);
      if (trade.side === "buy") { share += trade.usd / cap; basis += trade.usd; invested += trade.usd; bought += trade.usd / cap; }
      else if (share > 0) {
        const part = Math.min(1, trade.usd / (share * cap));
        realized += trade.usd - basis * part;
        basis *= 1 - part;
        share *= 1 - part;
      }
    }
    const pnl = realized + share * value - basis;
    line.push({ at, value, pnl, pct: invested ? pnl / invested * 100 : null });
  }
  return { line, invested, averageEntry: bought ? invested / bought : null };
}

function trade(callsign: string, symbol: string, status: string, caps: number[], trades: ReplayTrade[], stepMs: number): PnlReplay {
  const start = END - (caps.length - 1) * stepMs;
  const series = caps.map((value, i) => ({ at: start + i * stepMs, value }));
  const placed = trades.map(t => ({ ...t, at: start + t.at * stepMs }));
  const { line, invested, averageEntry } = tradeLine(series, placed);
  const last = line.at(-1)!;
  return {
    kind: "trade", callsign, status, endMs: END, coin: { symbol },
    line, marks: tradeMarks(placed, series), ...(averageEntry !== null && { entry: averageEntry }),
    total: last.pnl.toFixed(2), returnText: last.pct === null ? null : signedPct(last.pct),
    facts: [["Invested", "$" + invested.toFixed(0)]],
  };
}

/** $JOEY, open: in early around $9K, added on the dip, took some profit, still riding at ~$180K. */
export const gainReplay = trade("kai", "JOEY", "Open position", walk(7, 96, 8_800, 0.034, 0.16),
  [{ at: 2, side: "buy", usd: 50 }, { at: 18, side: "buy", usd: 25 }, { at: 58, side: "sell", usd: 120 }, { at: 74, side: "buy", usd: 40 }], 3 * HOUR);

/** $FLAME, closed: bought near the top, averaged down, sold the rest on the way out. */
export const lossReplay = trade("kai", "FLAME", "Closed position", walk(11, 60, 42_000, -0.02, 0.12),
  [{ at: 1, side: "buy", usd: 120 }, { at: 22, side: "buy", usd: 60 }, { at: 40, side: "sell", usd: 50 }, { at: 59, side: "sell", usd: 38 }], 2 * HOUR);

/** Too few prices to draw a line: the two amounts are what is known. */
export const amountsReplay: PnlReplay = {
  kind: "trade", callsign: "kai", status: "Open position", endMs: END, coin: { symbol: "JOEY" },
  line: [], marks: [], amounts: [50, 180], total: "130.00", returnText: "+260%",
  facts: [["Invested", "$50.00"], ["With profit", "$180.00"]],
};

const days = [0, -1.2, 2.8, 1.9, 6.4, 5.1, 9.7, 12.4];
/** The portfolio over 7 days, one coin unpriced: an approximate total, which names the coin and shows no return. */
export const portfolioReplay: PnlReplay = {
  kind: "portfolio", callsign: "kai", status: "7 days", endMs: END, approximate: true, note: "Skips QSUI",
  line: days.map((pnl, i) => ({ at: END - (7 - i) * 24 * HOUR, value: pnl, pnl, pct: pnl / 40 * 100 })),
  marks: [
    { at: END - 6.5 * 24 * HOUR, side: "buy", symbol: "JOEY" },
    { at: END - 4.6 * 24 * HOUR, side: "buy", symbol: "QSUI" },
    { at: END - 3.2 * 24 * HOUR, side: "sell", symbol: "FLAME" },
    { at: END - 1.4 * 24 * HOUR, side: "buy", symbol: "ONE" },
  ],
  total: "12.40", returnText: null,
  facts: [["Realized", pnlFigure("4.10").text], ["Unrealized", pnlFigure("8.30").text], ["Best · $JOEY", pnlFigure("9.20").text]],
};

/** All time, six coins left out: two named, the rest counted, as the profile's badge says it. */
export const skippedReplay: PnlReplay = { ...portfolioReplay, status: "All time", note: "Skips BCAT, NPCS and 4 more" };
