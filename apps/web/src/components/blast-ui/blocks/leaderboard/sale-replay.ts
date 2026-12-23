import type { SmartMoneyFill, SmartMoneySaleTrade } from "@blast/core/modules/social/contracts/smart-money.ts";
import { lastingMarks, valueAt, type PnlReplay, type ReplayMark } from "../profile/pnl-replay.ts";
import type { CardOwner } from "./card-session.ts";
import { fillCap, type SaleStory } from "./feed";
import { SCORE_LABEL, compactPnl, money, saleReturn } from "./scores";

type Drawn = Pick<PnlReplay, "line" | "marks" | "entry">;
const RECEIPT: Drawn = { line: [], marks: [] };
/** The read keeps a round's first buy and its latest trades, this many in all. At the limit there may be more buys. */
const TRADES_READ = 100;

/** The market cap from the first buy to the sale, each trade at its own price. Without both ends there is no line. */
function drawn(t: SmartMoneyFill, story: SaleStory | null): Drawn {
  const first = story?.trades[0];
  const sold = story?.trades.at(-1);
  const exit = fillCap(t.usd, t.amount, story?.supply ?? null);
  if (!story || first?.side !== "buy" || sold?.side !== "sell" || sold.atMs <= first.atMs || exit === null) return RECEIPT;
  const lone = story.trades.length < TRADES_READ && story.trades.filter(trade => trade.side === "buy").length === 1;
  const entry = fillCap(t.costUsd, t.amount, story.supply);
  const supply = Number(story.supply) / 10 ** t.decimals;
  const pnl = Number(t.profitUsd);
  const line = story.points.flatMap(({ atMs, priceUsd }) => priceUsd ? [{ at: atMs, value: priceUsd * supply, pnl, pct: null }] : []);
  if (line[0]?.at !== first.atMs || line.at(-1)?.at !== sold.atMs) return RECEIPT;
  // The two marks with words say the figures of the row the card opened from: a lone buy is its average entry.
  const capOf = (trade: SmartMoneySaleTrade) => {
    if (trade === sold) return exit;
    if (trade === first && lone && entry !== null) return entry;
    return fillCap(trade.usd, trade.amount, story.supply) ?? valueAt(line, trade.atMs);
  };
  const marks = story.trades.map((trade): ReplayMark => ({
    at: trade.atMs, side: trade.side, value: capOf(trade),
    ...(trade === first && { word: trade.presale ? "Presale" : "Bought" }),
    ...(trade === sold && { word: "Sold" }),
  }));
  // The line starts and ends on those two marks, whatever cents the row's dollars were rounded to.
  const ends = line.map((point, i) => i === 0 || i === line.length - 1 ? { ...point, value: marks.at(i && -1)!.value! } : point);
  return { line: ends, marks: lastingMarks(marks), ...(!lone && entry !== null && { entry }) };
}

/** The receipt keeps the exact realized outcome. The line only shows where it came from. */
export function saleReplay({ p, t }: { p: CardOwner; t: SmartMoneyFill }, label: string, story: SaleStory | null): PnlReplay {
  const result = money(t.profitUsd);
  const board = p.wallet === null && p.pnlUsd != null ? SCORE_LABEL + " " + compactPnl(p.pnlUsd) : undefined;
  const returnText = saleReturn(t.returnPct);
  const receipt = money(t.costUsd, false) + " became " + money(t.usd, false);
  const description = [label, board, "$" + t.symbol + " realized PnL " + result, returnText, receipt].filter(Boolean).join(", ");
  const rank = p.rank > 0 ? "RANK #" + String(p.rank).padStart(2, "0") : "Sold";
  return {
    kind: "sale", callsign: p.callsign ?? label, avatar: p.avatarUrl ?? (p.callsign === t.callsign ? t.avatarUrl : null), status: rank,
    sale: { identity: label, result, description, cost: Number(t.costUsd), proceeds: Number(t.usd), board },
    coin: { symbol: t.symbol, icon: t.icon }, ...drawn(t, story), endMs: t.timestampMs,
    total: t.profitUsd!, returnText,
    facts: [["Cost", money(t.costUsd, false)], ["Sold", money(t.usd, false)]],
  };
}
