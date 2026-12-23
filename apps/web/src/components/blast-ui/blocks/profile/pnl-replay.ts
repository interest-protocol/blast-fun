import { shortDollars } from "@blast/core/web/format.ts";
import { pnlFigure } from "./pnl-model.ts";

/**
 * A replayed PnL card: one trade (the line is the coin's market cap) or the whole portfolio (the line is the
 * trading PnL itself). `pnl[i]` is the profit at `line[i].at`; the last entry is the exact server figure.
 */
export type ReplayPoint = Readonly<{ at: number; value: number; pnl: number; pct: number | null }>;
export type ReplayMark = Readonly<{
  at: number;
  side: "buy" | "sell";
  icon?: string | null;
  symbol?: string;
  /** The trade's own figure, where it is known better than the line. */
  value?: number;
  /** "Bought" or "Sold", said beside the mark with its figure. Only the first buy and the exit carry one. */
  word?: string;
}>;
export type PnlReplay = Readonly<{
  kind: "trade" | "portfolio" | "sale";
  /** A leaderboard sale is a receipt: its money is the sale's own, and the line only shows where it came from. */
  sale?: Readonly<{ identity: string; result: string; description: string; cost: number; proceeds: number; board?: string }>;
  callsign: string;
  avatar?: string | null;
  /** "Open", "Closed", "7 days"… the status beside the coin or portfolio. */
  status: string;
  endMs: number;
  coin?: Readonly<{ symbol: string; icon?: string | null }>;
  line: readonly ReplayPoint[];
  marks: readonly ReplayMark[];
  /** The average buy's market cap, when more than one buy makes it differ from the first. */
  entry?: number;
  /** The exact closing figures, shown once the replay reaches the end. */
  total: string;
  returnText: string | null;
  facts: readonly (readonly [label: string, value: string])[];
  /** Some coins could not be valued: the total reads "≈". */
  approximate?: boolean;
  /** Which coins an approximate total skips, in the profile badge's words: "Skips BCAT, NPCS and 4 more". */
  note?: string;
}>;

/** Thin markets can still replay the two amounts on a completed receipt. */
export function canPlay(replay: PnlReplay) {
  return replay.line.length > 1 || !!(replay.sale && Math.max(replay.sale.cost, replay.sale.proceeds) > 0);
}

export type ReplayFrame = Readonly<{
  /** 0…1 across the line, by time. */
  x: number;
  value: number;
  pnl: string;
  tone: "up" | "down" | null;
  pct: string | null;
  tag: string;
}>;

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export function signedPct(value: number) {
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return (rounded > 0 ? "+" : rounded < 0 ? "−" : "") + Math.abs(rounded).toLocaleString("en-US") + "%";
}

/** A sub-cent move can still have a visible percentage on a small position. */
function tradePercentageTone(kind: PnlReplay["kind"], text: string | null): ReplayFrame["tone"] {
  if (kind !== "trade") return null;
  if (text?.startsWith("+")) return "up";
  return text && /^[−-]/.test(text) ? "down" : null;
}

/** Where the head is at `progress` (0…1 of the replay time), and the figures it reads there. */
export function replayFrame(replay: PnlReplay, progress: number): ReplayFrame {
  const { line } = replay;
  if (replay.sale) {
    const x = Math.min(1, Math.max(0, progress));
    const at = (line[0]?.at ?? 0) + x * ((line.at(-1)?.at ?? 0) - (line[0]?.at ?? 0));
    const value = line.length ? valueAt(line, at) : 0;
    return { x, value, pnl: replay.sale.result, tone: pnlFigure(replay.total).tone, pct: replay.returnText,
      tag: shortDollars(value) };
  }
  const first = line[0]!;
  const last = line.at(-1)!;
  const span = Math.max(1, last.at - first.at);
  const end = progress >= 1;
  const at = lerp(first.at, last.at, Math.min(1, Math.max(0, progress)));
  let i = 0;
  while (i < line.length - 2 && line[i + 1]!.at <= at) i++;
  const a = line[i]!;
  const b = line[Math.min(i + 1, line.length - 1)]!;
  const k = b.at === a.at ? 1 : Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at)));
  const value = lerp(a.value, b.value, k);
  const profit = lerp(a.pnl, b.pnl, k);
  const pct = a.pct === null || b.pct === null ? null : lerp(a.pct, b.pct, k);
  const figure = end ? pnlFigure(replay.total) : pnlFigure(profit.toFixed(2));
  const displayPct = end ? replay.returnText : pct === null ? null : signedPct(pct);
  const approx = replay.approximate ? "≈\u00a0" : "";
  return {
    x: (at - first.at) / span,
    value,
    pnl: approx + figure.text,
    tone: figure.tone ?? tradePercentageTone(replay.kind, displayPct),
    pct: displayPct,
    tag: replay.kind === "trade" ? shortDollars(value) : approx + pnlFigure(value.toFixed(2), false, true).text,
  };
}

/** The line's own value at a time, for placing a mark on it. */
export function valueAt(line: readonly ReplayPoint[], at: number) {
  let i = 0;
  while (i < line.length - 2 && line[i + 1]!.at <= at) i++;
  const a = line[i]!;
  const b = line[Math.min(i + 1, line.length - 1)]!;
  const k = b.at === a.at ? 1 : Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at)));
  return lerp(a.value, b.value, k);
}

/** More marks than this crowd a 310px line: an even spread from the first trade to the last, and every mark with a word. */
export function lastingMarks(marks: readonly ReplayMark[], max = 24): ReplayMark[] {
  if (marks.length <= max) return [...marks];
  const spread = new Set(Array.from({ length: max }, (_, i) => Math.round(i * (marks.length - 1) / (max - 1))));
  return marks.filter((mark, i) => spread.has(i) || mark.word);
}

/**
 * The words for one coin's trades: where the first buy was, unless older trades are missing, and the last sale. A trade
 * the coin had no price at keeps its mark, and says no figure.
 */
export function tradeMarks(trades: readonly Pick<ReplayTrade, "at" | "side">[], caps: readonly Pick<ReplayPoint, "at" | "value">[], complete = true): ReplayMark[] {
  const known = new Map(caps.map(cap => [cap.at, cap.value]));
  const bought = complete ? trades.findIndex(trade => trade.side === "buy") : -1;
  const sold = trades.findLastIndex(trade => trade.side === "sell");
  return lastingMarks(trades.map(({ at, side }, index) => {
    const value = known.get(at);
    if (value === undefined || (index !== bought && index !== sold)) return { at, side, value };
    return { at, side, value, word: index === bought ? "Bought" : "Sold" };
  }));
}

export type ReplayTrade = Readonly<{ at: number; side: "buy" | "sell"; usd: number }>;

/**
 * One coin's position along its market-cap line. A buy of $u at market cap M takes u / M of the supply, so the
 * holding's worth at any later cap is that share times the cap: no token amounts or decimals are needed.
 */
export function tradeLine(caps: readonly Readonly<{ at: number; value: number }>[], trades: readonly ReplayTrade[]) {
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
