/*
 * What the board needs to know about a coin: what it is really worth, how full its curve is and how busy it is.
 */
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { BoardFlow, BoardRankCoin } from "#web/components/blast-ui/blocks/home/board/board-seats.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";

import { homeCoinKey } from "../../coin-home/home-model.ts";
import type { LiveStat } from "../app-home-live.ts";
import { windowFlow, type LiveFigures } from "../app-home-model.ts";
import { isDexMarket, marketCapOf } from "../home-coin-view.ts";

const BPS = 10_000;
/** A default launch's curve: its share of the supply, and its virtual money for every dollar of its target (`LAUNCH_CURVE_SHAPE`). */
export const CURVE_SHARE = .8194;
export const CURVE_VIRTUAL = 6 / 17;
/** The day that curve replaced the first one, which has as much virtual money as its target. */
const CURVE_SINCE_MS = Date.UTC(2026, 11, 3);

/** What a market cap on a curve is made of: the cap the site shows, the real dollars in the curve, how full it is and when it launched. */
type CurveCap = Readonly<{ shown: number | null; money: number | null; full: number; launchedMs: number | null }>;

/**
 * The virtual dollars of a curve, from the market cap the site shows and the real dollars in it. On the curve the two are
 * tied: shown × share = (virtual + money)² / virtual. Two answers fit. The bigger one is right until as much real money
 * came in as there was virtual money. Past that point the smaller one is, which only today's default launch reaches.
 */
function virtualUsd(money: number, { shown, full, launchedMs }: CurveCap): number {
  const sum = (shown ?? 0) * CURVE_SHARE - 2 * money;
  const bigger = Math.max(money, (sum + Math.sqrt(Math.max(0, sum ** 2 - 4 * money ** 2))) / 2);
  const smaller = money ** 2 / bigger;
  const byDefault = full > 0 && (launchedMs ?? 0) >= CURVE_SINCE_MS ? money / full * CURVE_VIRTUAL : 0;
  return Math.abs(smaller - byDefault) < byDefault * .1 ? smaller : bigger;
}

/**
 * A market cap in real dollars: what the coins people hold are worth at today's price. Virtual liquidity gives the coins
 * still in the curve a price too, so a coin with $82 in it can show a cap of $4.3M. Those do not count here.
 */
export function realCapUsd(curve: CurveCap): number | null {
  const { money } = curve;
  if (money === null) return null;
  return money <= 0 ? 0 : money * (1 + money / virtualUsd(money, curve));
}

/** What buyers paid into the curve, in dollars: as the feed has it, else as the read of a coin you hold does. Null until one of them says it. */
function curveMoneyUsd(row: AppHomeCoin, figures: LiveFigures): number | null {
  const live = figures.health?.liquidityUsd;
  if (live != null) return live;
  if (row.curve_liquidity) return Number(row.curve_liquidity.usd);
  return (figures.progressBps ?? row.progress_bps) === 0 ? 0 : null;
}

export function realCapOf(row: AppHomeCoin, figures: LiveFigures): number | null {
  const cap = marketCapOf(row, figures);
  const shown = cap === null ? null : Number(cap);
  // The feed says first that the money left the curve for a pool: every coin is out then, and the shown cap is real.
  if (isDexMarket(row) || figures.health?.liquidityUsd === null) return shown;
  return realCapUsd({
    shown, money: curveMoneyUsd(row, figures), full: (figures.progressBps ?? row.progress_bps ?? 0) / BPS, launchedMs: row.launched_ms ?? null,
  });
}

/** You sold the last of it since your wallet was read. What can only be claimed is still yours. */
export function soldOut({ balance }: Pick<PortfolioCoin, "balance">, { held, readAt }: Pick<QuickSellControl, "held" | "readAt">): boolean {
  return balance !== "0" && readAt !== undefined && !held;
}

const DAY_HOURS = 24;

/** Trades over the last hour, plus an average hour of the day, so a quiet hour still has an order. */
function hourOf(row: AppHomeCoin, stat: LiveStat | undefined, nowMs: number): BoardFlow {
  const usd = Number(windowFlow(stat, "1h", 0, nowMs)?.volumeUsd ?? 0);
  const counted = stat?.flowAtMs !== undefined && nowMs <= stat.flowAtMs + HOME_WINDOW_MS["1h"];
  const buyers = counted ? stat.flow?.["1h"]?.[0] ?? 0 : 0;
  const day = row.activity.window === "24h" ? { usd: Number(row.volume_usd ?? 0), buyers: row.activity.buyers } : { usd: 0, buyers: 0 };
  return { usd: usd + day.usd / DAY_HOURS, buyers: buyers + day.buyers / DAY_HOURS };
}

function minutesOf(figures: LiveFigures, stat: LiveStat | undefined, hour: BoardFlow, nowMs: number): BoardFlow {
  const recent = figures.recentVolume;
  const usd = recent && nowMs - recent.atMs < HOME_WINDOW_MS["5m"] ? Number(recent.usd ?? 0) : 0;
  const counted = stat?.flowAtMs !== undefined && nowMs <= stat.flowAtMs + HOME_WINDOW_MS["5m"];
  return { usd: usd + hour.usd / 12, buyers: (counted ? stat.flow?.["5m"]?.[0] ?? 0 : 0) + hour.buyers / 12 };
}

export type BoardFacts = Readonly<{
  figures: LiveFigures;
  stat: LiveStat | undefined;
  /** What you hold of it, in dollars: 0 while it has no price. Null when you hold none. */
  mine: number | null;
  nowMs: number;
}>;

/** One coin as the board ranks and sizes it. Null for a sale that still raises: it has no price yet. */
export function boardRankCoin(row: AppHomeCoin, column: AppHomeColumn, { figures, stat, mine, nowMs }: BoardFacts): BoardRankCoin | null {
  if (column !== "graduated" && !row.curve) return null;
  const hour = hourOf(row, stat, nowMs);
  return {
    key: homeCoinKey(row),
    stage: column,
    cap: realCapOf(row, figures),
    full: column === "graduated" ? 1 : (figures.progressBps ?? row.progress_bps ?? 0) / BPS,
    launchedMs: row.launched_ms ?? null,
    mine, hour, minutes: minutesOf(figures, stat, hour, nowMs),
  };
}
