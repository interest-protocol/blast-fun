/*
 * The Theses tab as one feed of theses and trades (H10): where each trade stands among the theses. Pure; the theses come
 * from `use-theses.ts` and the trades from the Live list.
 */
import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";

import type { ThesisOrder } from "../app-home-model.ts";
import type { LiveTrade } from "../live-trades-model.ts";

/** Trades in a row before the rest fold into one line, so a busy hour never buries what people wrote. */
export const RUN_SHOWN = 3;

/** Trades with no thesis between them. `key` is the thesis under them, so a run the reader opened stays that run as trades land. */
export type TradeRun = Readonly<{ kind: "trades"; key: string; trades: readonly LiveTrade[] }>;
export type FeedEntry = TradeRun | Readonly<{ kind: "thesis"; card: ThesisCard }>;

const END = "end";

/**
 * The feed, top to bottom. New and Following go by time, trades and theses alike. Top keeps the theses in their rank, with
 * the next three newest trades over each. `more`: theses are still to come, so the trades past the last one wait for them.
 * `grid`: a run is a card as tall as a thesis, so fewer than three trades wait for the next to fill it.
 */
export function homeFeed({ order, theses, more, trades, grid }: Readonly<{
  order: ThesisOrder; theses: readonly ThesisCard[]; more: boolean; trades: readonly LiveTrade[]; grid: boolean;
}>): readonly FeedEntry[] {
  const entries: FeedEntry[] = [];
  let next = 0;
  const run = (key: string, until: number) => {
    if (until > next) entries.push({ kind: "trades", key, trades: trades.slice(next, until) });
    next = Math.max(next, until);
  };
  for (const card of theses) {
    const older = trades.findIndex(({ atMs }) => atMs < card.created_at_ms);
    const until = order === "top" ? Math.min(next + RUN_SHOWN, trades.length) : older < 0 ? trades.length : older;
    if (!grid || until - next >= RUN_SHOWN) run(card.thesis_id, until);
    entries.push({ kind: "thesis", card });
  }
  if (!more) run(END, trades.length);
  return entries;
}

/** What a run shows: three trades and how many are folded, or every one once it is open. */
export function shownRun({ trades }: Pick<TradeRun, "trades">, open: boolean): Readonly<{ rows: readonly LiveTrade[]; folded: number }> {
  return { rows: open ? trades : trades.slice(0, RUN_SHOWN), folded: Math.max(0, trades.length - RUN_SHOWN) };
}

/** How many trades landed over the ones shown. A trade that came late, under them, is not news. */
export function landedOver(shown: readonly LiveTrade[], now: readonly LiveTrade[]): number {
  const known = new Set(shown.map(({ id }) => id));
  const first = now.findIndex(({ id }) => known.has(id));
  return first < 0 ? now.length : first;
}
