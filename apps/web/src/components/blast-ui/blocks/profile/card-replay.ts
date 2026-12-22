import { shortDollars } from "@blast/core/web/format.ts";
import type { PnlReplay as ReplayRead, PnlReplayRange } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "./pnl-card.ts";
import { pnlFigure } from "./pnl-model.ts";
import { tradeLine, type PnlReplay, type ReplayMark, type ReplayPoint } from "./pnl-replay.ts";

const DAY = 86_400_000;
/** More pips than this crowd a 264px line; keep an even spread that still starts and ends on real trades. */
const MAX_MARKS = { trade: 24, portfolio: 14 } as const;

/** Which replay a card asks the server for: one coin, or the portfolio over the card's range. A wallet card has none. */
export function replayScope(card: PnlCard): Readonly<{ range: PnlReplayRange } | { coin: string }> | null {
  // The server replays an account's linked wallets together, never one of them alone.
  if (card.wallet) return null;
  if (card.asset) return { coin: card.asset.coin_type };
  return { range: card.days === 7 ? "1w" : card.days === 30 ? "1m" : "all" };
}

function spread<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  return Array.from({ length: max }, (_, i) => items[Math.round(i * (items.length - 1) / (max - 1))]!);
}

/** End the line on the exact figure, so the head lands where the card's total reads. */
function settle(line: ReplayPoint[], total: string, portfolio: boolean): ReplayPoint[] {
  const last = line.at(-1);
  if (!last) return line;
  const pnl = Number(total);
  return [...line.slice(0, -1), { ...last, pnl, value: portfolio ? pnl : last.value }];
}

function portfolioFacts(card: PnlCard, trades: number | null) {
  const facts: [string, string][] = [["Realized", pnlFigure(card.figures.realized_usd).text], ["Unrealized", pnlFigure(card.figures.unrealized_usd).text]];
  if (trades) facts.push(["Trades", trades >= 100 ? "100+" : String(trades)]);
  return facts;
}

function portfolioReplay(card: PnlCard, read: ReplayRead | null, nowMs: number): PnlReplay | null {
  const total = card.figures.total_usd!;
  let line: ReplayPoint[];
  let marks: ReplayMark[] = [];
  if (read?.replay === "portfolio") {
    line = read.points.flatMap(p => p.value_usd === null ? [] : [{ at: p.at_ms, value: p.value_usd, pnl: p.value_usd, pct: null }]);
    marks = spread(read.trades, MAX_MARKS.portfolio).map(t => ({ at: t.at_ms, side: t.side, icon: t.icon_url, symbol: t.symbol ?? undefined }));
  } else if (card.values && card.values.length > 1) {
    // Before the replay read answers (or on an API without it), the period's daily marks are the line.
    const values = card.values;
    line = values.map((pnl, i) => ({ at: nowMs - (values.length - 1 - i) * DAY, value: pnl, pnl, pct: null }));
  } else return null;
  if (line.length < 2) return null;
  return {
    kind: "portfolio", callsign: card.callsign, avatar: card.avatar, endMs: line.at(-1)!.at,
    status: card.wallet ? "Wallet" : card.days ? card.days + " days" : "All time",
    line: settle(line, total, true), marks, total, returnText: card.returnText ?? null,
    ...(card.note === undefined ? {} : { approximate: true, note: card.note }),
    facts: portfolioFacts(card, read?.replay === "portfolio" ? read.trades.length : null),
  };
}

function tradeReplay(card: PnlCard, read: ReplayRead | null): PnlReplay | null {
  const asset = card.asset!;
  if (read?.replay !== "coin" || read.coin_type !== asset.coin_type) return null;
  const caps = read.points.flatMap(p => p.value_usd === null || p.value_usd <= 0 ? [] : [{ at: p.at_ms, value: p.value_usd }]);
  const priced = read.trades.flatMap(t => t.usd === null ? [] : [{ at: t.at_ms, side: t.side, usd: t.usd }]);
  if (caps.length < 2 || !priced.length) return null;
  const { line, invested, averageEntry } = tradeLine(caps, priced);
  if (line.length < 2) return null;
  const selected = card.period === "Open trade" ? asset.open_trade :
    card.period === "Last closed trade" ? asset.last_closed_trade : undefined;
  const closed = card.period === "Last closed trade" || (card.period !== "Open trade" && asset.tracked_balance === "0");
  // The replay read spans every purchase of this coin across linked wallets. A reopened
  // position may have a different basis. In that case keep the selected trade's still.
  if (selected && (selected.invested_usd !== invested.toFixed(2) ||
    (asset.invested_usd !== undefined && selected.invested_usd !== asset.invested_usd) ||
    (closed ? asset.tracked_balance !== "0" : !!asset.last_closed_trade))) return null;
  const basis = selected?.invested_usd ?? asset.invested_usd;
  return {
    kind: "trade", callsign: card.callsign, avatar: card.avatar, endMs: line.at(-1)!.at,
    status: closed ? "Closed" : "Open",
    coin: { symbol: asset.symbol.replace(/^\$/, ""), icon: asset.icon_url },
    line: settle(line, card.figures.total_usd!, false),
    marks: spread(read.trades, MAX_MARKS.trade).map(t => ({ at: t.at_ms, side: t.side })),
    total: card.figures.total_usd!, returnText: card.returnText ?? null,
    facts: [["Invested", basis ? pnlFigure(basis).text.replace(/^\+/, "") : shortDollars(invested)], ["Avg entry", averageEntry ? shortDollars(averageEntry) : "—"], [closed ? "Exit cap" : "Market cap", ""]],
  };
}

/**
 * The replay for a PnL card. The server's replay read supplies the line and the dated trades; the card supplies
 * the exact closing figures. Null when there is nothing honest to draw (the caller keeps the still card).
 */
export function cardReplay(card: PnlCard, read: ReplayRead | null, nowMs: number): PnlReplay | null {
  if (card.figures.total_usd === null) return null;
  return card.asset ? tradeReplay(card, read) : portfolioReplay(card, read, nowMs);
}
