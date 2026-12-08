/*
 * Trader stats and the creator line from the Home read and its live figures. The blocks draw
 * these (`CoinStats`, `CoinCreator`); every item is absent when there is nothing to show.
 */
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { shortAddress, shortQty } from "@blast/core/lib/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { shareText, type CoinCreator, type CoinStat, type CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";

import type { LiveStat } from "./app-home-live.ts";

/**
 * Holder health and money flow for one coin. All optional: null or absent means unknown, which
 * shows nothing. Shares are basis points of live supply, dollars are plain numbers.
 */
export type TraderHealth = Readonly<{
  devBps?: number | null;
  devSold?: boolean | null;
  top10Bps?: number | null;
  sniperBps?: number | null;
  insiderBps?: number | null;
  bundledBps?: number | null;
  /** Bought minus sold in the picked window, in dollars. */
  netUsd?: number | null;
  /** Bonding-curve trading fees, in dollars. */
  feesUsd?: number | null;
  /** The shares are held from before the live feed went stale or down: Dev and Top 10 say "old". */
  old?: boolean;
}>;

/**
 * The lane feed's holder-health fields, by the names the lane-feed session fixed (blast-fun#375 and
 * its follow-up). `LiveStat` in this base carries only `dev`, so the rest are read as optional
 * extras and each one is absent until the feed sends it. Shares are basis points; quote amounts
 * are decimal strings of quote atoms (SUI mist), converted to dollars here.
 */
export type FeedHealth = Readonly<{
  dev?: Readonly<{ bps: number | null; sold: boolean | null }>;
  top10Bps?: number;
  sniperBps?: number;
  insiderBps?: number;
  bundledBps?: number;
  feesQuote?: string;
  netQuote?: Readonly<Partial<Record<HomeWindow, string>>>;
}>;

/** Dollars per whole quote coin and the quote's decimals; null when no rate is known. */
export type QuoteRate = Readonly<{ decimals: number; usd: number }> | null;

function quoteUsd(atoms: string | undefined, rate: QuoteRate): number | null {
  if (atoms === undefined || rate === null || !/^-?\d+$/.test(atoms)) return null;
  const usd = Number(atoms) / 10 ** rate.decimals * rate.usd;
  return Number.isFinite(usd) ? usd : null;
}

/** The feed's holder shares that are present; a field the feed has not sent stays absent. */
function feedShares(stat: FeedHealth): TraderHealth {
  return {
    ...(stat.dev && { devBps: stat.dev.bps, devSold: stat.dev.sold }),
    ...(stat.top10Bps !== undefined && { top10Bps: stat.top10Bps }),
    ...(stat.sniperBps !== undefined && { sniperBps: stat.sniperBps }),
    ...(stat.insiderBps !== undefined && { insiderBps: stat.insiderBps }),
    ...(stat.bundledBps !== undefined && { bundledBps: stat.bundledBps }),
  };
}

/**
 * The one place the live feed's holder health enters Home. Each field is optional: a missing one
 * shows nothing. Net flow and fees need the quote's dollar rate (`rate`); without one they stay
 * hidden rather than show a guess. `old` marks shares held while the feed is not live.
 */
export function traderHealthOf(stat: (LiveStat & FeedHealth) | undefined, window: HomeWindow, rate: QuoteRate = null, old = false): TraderHealth {
  if (!stat) return {};
  return {
    ...feedShares(stat),
    netUsd: quoteUsd(stat.netQuote?.[window], rate),
    feesUsd: quoteUsd(stat.feesQuote, rate),
    ...(old && { old: true }),
  };
}

const SPOKEN: Readonly<Record<HomeWindow, string>> = { "5m": "5 minutes", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };

/** A window's trade count: the total, and its buys and sells when they are known. */
export type WindowTrades = Readonly<{ total: number; buys?: number; sells?: number }>;

export type StatFigures = Readonly<{
  window: HomeWindow;
  /** Trades in the window (`windowTrades`), the same count the List's Trades column shows. */
  trades?: WindowTrades | null;
  health?: TraderHealth;
  /** The pool liquidity as shown, with its dollars for sorting. */
  liquidity?: Readonly<{ text: string; label: string; usd: number }>;
}>;

const counted = (count: number) => count.toLocaleString("en-US");

function txStat(trades: WindowTrades | null | undefined, period: string): CoinStat | undefined {
  if (!trades || trades.total <= 0) return undefined;
  const said = `${counted(trades.total)} trades in the last ${period}`;
  const sides = trades.buys !== undefined && trades.sells !== undefined ? `: ${counted(trades.buys)} buys, ${counted(trades.sells)} sells` : "";
  return { text: shortQty(trades.total), value: trades.total, say: `${said}${sides}` };
}

/** Whole dollars or cents, short; nothing for nothing, and a sub-cent amount is nothing too, never "$0". */
function dollars(usd: number | null | undefined): string | null {
  if (usd == null || !Number.isFinite(usd) || Math.abs(usd) < 0.01) return null;
  const text = readableUsd(Math.abs(usd).toFixed(2));
  return text.startsWith("$") ? text : null;
}

function netStat(usd: number | null | undefined, period: string): CoinStat | undefined {
  const net = dollars(usd);
  if (net === null || usd == null) return undefined;
  const up = usd > 0;
  return { text: `${up ? "+" : "−"}${net}`, value: usd, tone: up ? "up" : "down", say: `Net ${up ? "buying" : "selling"} ${net} in the last ${period}` };
}

function share(bps: number | null | undefined, say: (text: string) => string, old = false): CoinStat | undefined {
  const text = shareText(bps);
  if (text === null || bps == null) return undefined;
  return { text, value: bps, say: old ? `${say(text)}, an older figure while the feed syncs` : say(text), ...(old && { old: true as const }) };
}

function devStat(health: TraderHealth): CoinStat | undefined {
  if (health.devSold === true) return { text: "Dev sold", value: health.devBps ?? 0, sold: true, say: "The dev has sold" };
  return share(health.devBps, (text) => `The dev holds ${text}`, health.old);
}

/** The rest of the phone Stats list: risk shares, liquidity, fees and pros. */
function extraStats(row: Pick<AppHomeCoin, "pro_traders">, health: TraderHealth, liquidity: StatFigures["liquidity"]): CoinStats {
  const fees = dollars(health.feesUsd);
  const pros = row.pro_traders;
  return {
    snipers: share(health.sniperBps, (text) => `Snipers hold ${text}`),
    insiders: share(health.insiderBps, (text) => `Insiders hold ${text}`),
    bundled: share(health.bundledBps, (text) => `Bundled wallets hold ${text}`),
    liq: liquidity && liquidity.usd > 0 ? { text: liquidity.text, value: liquidity.usd, say: liquidity.label } : undefined,
    fees: fees !== null && health.feesUsd != null && health.feesUsd > 0 ? { text: fees, value: health.feesUsd, say: `${fees} in trading fees` } : undefined,
    pros: pros != null && pros > 0 ? { text: shortQty(pros), value: pros, say: `${counted(pros)} top traders hold it` } : undefined,
  };
}

/** Only the stats that have something to say. */
function present(stats: CoinStats): CoinStats {
  return Object.fromEntries(Object.entries(stats).filter(([, stat]) => stat !== undefined)) as CoinStats;
}

/** The trader stats a coin has right now; a stat with nothing to say is left out. */
export function coinStatsOf(row: Pick<AppHomeCoin, "pro_traders">, { window, trades, health = {}, liquidity }: StatFigures): CoinStats {
  const period = SPOKEN[window];
  return present({
    tx: txStat(trades, period),
    net: netStat(health.netUsd, period),
    top10: share(health.top10Bps, (text) => `Top 10 holders own ${text}`, health.old),
    dev: devStat(health),
    ...extraStats(row, health, liquidity),
  });
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** "4 launches · 1 graduated", "1 launch"; absent with no earlier launch. */
function launchesText(launches: number, graduated: number): string | undefined {
  if (launches <= 0) return undefined;
  return graduated > 0 ? `${plural(launches, "launch", "launches")} · ${graduated.toLocaleString("en-US")} graduated` : plural(launches, "launch", "launches");
}

/**
 * The creator line: the linked X handle, else the Blast callsign, else the wallet shortened (with
 * a copy control). Unknown creator (null, or absent from an older server) shows nothing.
 */
export function creatorView(creator: AppHomeCoin["creator"]): CoinCreator | undefined {
  if (!creator) return undefined;
  const handle = creator.x_handle ? `@${creator.x_handle}` : creator.callsign;
  const name = handle ?? shortAddress(creator.address);
  const count = creator.x_followers;
  const followers = count != null && count > 0 ? `${count < 10_000 ? count.toLocaleString("en-US") : shortQty(count)} ${count === 1 ? "follower" : "followers"}` : undefined;
  const launches = launchesText(creator.launches, creator.graduated);
  const said = [`by ${handle ?? `wallet ${name}`}`, ...(followers ? [followers] : []), ...(launches ? [`earlier ${launches.replace(" · ", ", ")}`] : [])];
  return {
    name,
    avatar: creator.avatar_url,
    address: creator.address,
    named: handle !== null,
    ...(followers ? { followers } : {}),
    ...(launches ? { launches } : {}),
    say: said.join(", "),
  };
}
