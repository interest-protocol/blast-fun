/*
 * What the board needs to know about a coin: what it is really worth, how full its curve is and how busy it is.
 */
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { BoardFlow, BoardRankCoin } from "#web/components/blast-ui/blocks/home/board/board-seats.ts";
import type { BuyModeSide } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";

import { homeCoinKey } from "../../coin-home/home-model.ts";
import type { LiveStat } from "../app-home-live.ts";
import { windowFlow, type LiveFigures } from "../app-home-model.ts";
import { isDexMarket, marketCapOf } from "../home-coin-view.ts";

const BPS = 10_000;

/** A default launch's curve: its virtual money for every dollar of its target, and its share of the supply. */
type CurveShape = Readonly<{ virtual: number; share: number }>;
export const CURVE: CurveShape = { virtual: 6 / 17, share: .8194 };
export const FIRST_CURVE: CurveShape = { virtual: 1, share: .7823 };
/** The day today's default replaced the first one. */
const CURVE_SINCE_MS = Date.UTC(2026, 11, 3);
/** How far the cap the site shows may be from what a default curve makes of it. */
const CURVE_FITS = .02;

/** One look at a coin on its curve: the market cap the site shows and the real money in it, in dollars, and how full it is. */
type CurveLook = Readonly<{ shown: number | null; money: number | null; bps: number | null }>;

/**
 * A market cap in real dollars: what the coins people hold are worth at today's price. Virtual liquidity gives the coins
 * still in the curve a price too, so a coin with $82 in it can show a cap of $4.3M. Those do not count here.
 *
 * Nobody says how much virtual money a curve has, but a default one's is known, and the shown cap tells whether this is
 * one: shown × share = (virtual + money)² / virtual. Null for a curve somebody set up their own way. Such a curve can
 * pass for a default one while it fills past the one point where both show the same cap. Nothing a coin sends tells
 * them apart there, and this is then less than 3 times the real cap.
 */
export function realCapUsd({ shown, money, bps }: CurveLook, { virtual, share }: CurveShape): number | null {
  if (money === 0) return 0;
  if (!shown || !money || !bps) return null;
  const virtualUsd = money / (bps / BPS) * virtual;
  const expected = (virtualUsd + money) ** 2 / virtualUsd / share;
  // How full it is comes rounded down to a basis point, which is much of a curve that is almost empty.
  return Math.abs(expected / shown - 1) <= CURVE_FITS + 1 / bps ? money * (1 + money / virtualUsd) : null;
}

const dollars = (usd: string | null | undefined) => usd == null ? null : Number(usd);

/** The newest three figures of one moment: a trade between two of them would look like another curve. */
function curveLook(row: AppHomeCoin, figures: LiveFigures, stat: LiveStat | undefined): CurveLook {
  const live = { shown: dollars(stat?.marketCapUsd), money: dollars(stat?.liquidityUsd), bps: stat?.progressBps ?? null };
  const read = { shown: dollars(row.market_cap_usd), money: dollars(row.curve_liquidity?.usd), bps: row.progress_bps };
  // Until a coin trades, the feed only says how much money it has, and the read has the rest.
  const both = { shown: dollars(marketCapOf(row, figures)), money: live.money ?? read.money, bps: figures.progressBps ?? row.progress_bps };
  const looks = (stat?.atMs ?? 0) >= (row.price_as_of_ms ?? 0) ? [live, read] : [read, live];
  return looks.find(({ shown, money, bps }) => shown !== null && money !== null && bps !== null) ?? both;
}

/** What a coin is worth in real dollars: its market cap, or the money in its curve where only that is known, which is less. */
export type BoardWorth = Readonly<{ usd: number; is: "cap" | "liquidity" }>;

/** Null until somebody says how much money is in it. */
export function worthOf(row: AppHomeCoin, figures: LiveFigures, stat: LiveStat | undefined): BoardWorth | null {
  // The feed says first that the money left the curve for a pool: every coin is out then, and the shown cap is real.
  if (isDexMarket(row) || figures.health?.liquidityUsd === null) {
    const usd = dollars(marketCapOf(row, figures));
    return usd === null ? null : { usd, is: "cap" };
  }
  const look = curveLook(row, figures, stat);
  if (look.money === null) return null;
  const usd = realCapUsd(look, (row.launched_ms ?? 0) >= CURVE_SINCE_MS ? CURVE : FIRST_CURVE);
  return usd === null ? { usd: look.money, is: "liquidity" } : { usd, is: "cap" };
}

/** You sold the last of it since your wallet was read. What can only be claimed is still yours. */
export function soldOut({ balance }: Pick<PortfolioCoin, "balance">, { held, readAt }: Pick<QuickSellControl, "held" | "readAt">): boolean {
  return balance !== "0" && readAt !== undefined && !held;
}

/** Why a coin cannot be traded now, on both its sides. */
export const waits = (blocked: string): BuyModeSide => ({ steps: [], covered: 0, blocked, send: () => undefined });
/** No trade goes at a price that stands still. */
export const PRICES_STOPPED = waits("Prices are not live");

/** Whether nobody says what the coin costs now: its own feed stopped, or a graduated coin's price was taken back. A curve always has a price. */
export function priceStopped(row: AppHomeCoin, { stopped, priceUsd, marketCapUsd }: LiveFigures): boolean {
  return stopped === true || (isDexMarket(row) && priceUsd === null && marketCapUsd === null);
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
  worth: BoardWorth | null;
  /** What you hold of it, in dollars: 0 while it has no price. Null when you hold none. */
  mine: number | null;
  nowMs: number;
}>;

/** One coin as the board ranks and sizes it. Null for a sale that still raises: it has no price yet. */
export function boardRankCoin(row: AppHomeCoin, column: AppHomeColumn, { figures, stat, worth, mine, nowMs }: BoardFacts): BoardRankCoin | null {
  if (column !== "graduated" && !row.curve) return null;
  const hour = hourOf(row, stat, nowMs);
  return {
    key: homeCoinKey(row),
    stage: column,
    cap: worth?.usd ?? null,
    full: column === "graduated" ? 1 : (figures.progressBps ?? row.progress_bps ?? 0) / BPS,
    launchedMs: row.launched_ms ?? null,
    mine, hour, minutes: minutesOf(figures, stat, hour, nowMs),
  };
}
