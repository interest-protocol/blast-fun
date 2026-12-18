import { pnlFigure } from "./pnl-model.ts";
import { shortDollars } from "@blast/core/web/format.ts";
import { signedPct, tradeLine, type PnlReplay, type ReplayTrade } from "./pnl-replay.ts";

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

function trade(callsign: string, symbol: string, status: string, caps: number[], trades: ReplayTrade[], stepMs: number): PnlReplay {
  const start = END - (caps.length - 1) * stepMs;
  const series = caps.map((value, i) => ({ at: start + i * stepMs, value }));
  const placed = trades.map(t => ({ ...t, at: start + t.at * stepMs }));
  const { line, invested, averageEntry } = tradeLine(series, placed);
  const last = line.at(-1)!;
  return {
    kind: "trade", callsign, status, endMs: END, coin: { symbol },
    line, marks: placed.map(t => ({ at: t.at, side: t.side })),
    total: last.pnl.toFixed(2), returnText: last.pct === null ? null : signedPct(last.pct),
    facts: [["Invested", "$" + invested.toFixed(0)], ["Avg entry", averageEntry ? shortDollars(averageEntry) : "—"], [status === "Closed" ? "Exit cap" : "Market cap", shortDollars(last.value)]],
  };
}

/** $JOEY, open: in early around $9K, added on the dip, took some profit, still riding at ~$180K. */
export const gainReplay = trade("kai", "JOEY", "Open", walk(7, 96, 8_800, 0.034, 0.16),
  [{ at: 2, side: "buy", usd: 50 }, { at: 18, side: "buy", usd: 25 }, { at: 58, side: "sell", usd: 120 }, { at: 74, side: "buy", usd: 40 }], 3 * HOUR);

/** $FLAME, closed: bought near the top, averaged down, sold the rest on the way out. */
export const lossReplay = trade("kai", "FLAME", "Closed", walk(11, 60, 42_000, -0.02, 0.12),
  [{ at: 1, side: "buy", usd: 120 }, { at: 22, side: "buy", usd: 60 }, { at: 40, side: "sell", usd: 50 }, { at: 59, side: "sell", usd: 38 }], 2 * HOUR);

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
