/*
 * Trader stats and the creator line from the Home read and its live figures. The blocks draw
 * these (`CoinStats`, `CoinCreator`); every item is absent when there is nothing to show.
 */
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { shortAddress, shortQty } from "@blast/core/lib/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { shareText, type CoinCreator, type CoinStat, type CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { holdersText as countText } from "#web/components/blast-ui/blocks/home/holder-count-text.ts";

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
  /** The launch curve's liquidity, in dollars. */
  liquidityUsd?: number | null;
  /** Held from before the live feed went stale or down: every live figure says "old". */
  old?: boolean;
}>;

/** A cent string as dollars; null for null, absent or unreadable. */
function usd(cents: string | null | undefined): number | null {
  if (cents == null) return null;
  const value = Number(cents);
  return Number.isFinite(value) ? value : null;
}

/**
 * The one place the live feed's trader stats enter Home: the lane feed's shares, liquidity, fees and
 * each window's net flow, already in dollars. Each field is optional: a missing one shows nothing.
 * A window's net is hidden once the window has rolled past the count (`flowAtMs`), since the feed
 * sends no frame for a window that empties. `old` marks figures held while the feed is not live.
 */
export function traderHealthOf(stat: LiveStat | undefined, window: HomeWindow, nowMs: number | undefined, old = false): TraderHealth {
  if (!stat) return {};
  const flowAtMs = stat.flowAtMs;
  const lapsed = nowMs !== undefined && flowAtMs !== undefined && nowMs > flowAtMs + HOME_WINDOW_MS[window];
  const net = lapsed ? null : usd(stat.flow?.[window]?.[2]);
  return {
    ...(stat.dev && { devBps: stat.dev.bps, devSold: stat.dev.sold }),
    ...(stat.top10Bps !== undefined && { top10Bps: stat.top10Bps }),
    ...(stat.sniperBps !== undefined && { sniperBps: stat.sniperBps }),
    ...(stat.insiderBps !== undefined && { insiderBps: stat.insiderBps }),
    ...(stat.bundledBps !== undefined && { bundledBps: stat.bundledBps }),
    netUsd: net,
    feesUsd: usd(stat.feesUsd),
    liquidityUsd: usd(stat.liquidityUsd),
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
const plural = (count: number, one: string, many: string) => `${counted(count)} ${count === 1 ? one : many}`;

function txStat(trades: WindowTrades | null | undefined, period: string): CoinStat | undefined {
  if (!trades || trades.total <= 0) return undefined;
  const said = `${plural(trades.total, "trade", "trades")} in the last ${period}`;
  const sides = trades.buys !== undefined && trades.sells !== undefined ? `: ${plural(trades.buys, "buy", "buys")}, ${plural(trades.sells, "sell", "sells")}` : "";
  return { text: countText(trades.total), value: trades.total, say: `${said}${sides}` };
}

/** A live figure held from before the feed stopped: it says "old", on screen and aloud. */
function held(stat: CoinStat | undefined, old: boolean | undefined): CoinStat | undefined {
  return stat && old ? { ...stat, say: `${stat.say}, an older figure while the feed syncs`, old: true } : stat;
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

function share(bps: number | null | undefined, say: (text: string) => string): CoinStat | undefined {
  const text = shareText(bps);
  if (text === null || bps == null) return undefined;
  return { text, value: bps, say: say(text) };
}

function devStat(health: TraderHealth): CoinStat | undefined {
  // A sold dev is the riskiest dev: it sorts past any share the dev could still hold.
  if (health.devSold === true) return { text: "Dev sold", value: 10_001, sold: true, say: "The dev has sold" };
  return share(health.devBps, (text) => `The dev holds ${text}`);
}

/** Pool liquidity when the coin has a pool, else the launch curve's from the feed. */
function liquidityStat(liquidity: StatFigures["liquidity"], health: TraderHealth): CoinStat | undefined {
  if (liquidity && liquidity.usd > 0) return { text: liquidity.text, value: liquidity.usd, say: liquidity.label };
  const curve = dollars(health.liquidityUsd);
  if (curve === null || health.liquidityUsd == null || health.liquidityUsd <= 0) return undefined;
  return held({ text: curve, value: health.liquidityUsd, say: `Curve liquidity: ${curve}` }, health.old);
}

/** The rest of the phone Stats list: risk shares, liquidity, fees and pros. */
function extraStats(row: Pick<AppHomeCoin, "pro_traders">, health: TraderHealth, liquidity: StatFigures["liquidity"]): CoinStats {
  const fees = dollars(health.feesUsd);
  const pros = row.pro_traders;
  const old = health.old;
  return {
    snipers: held(share(health.sniperBps, (text) => `Snipers hold ${text}`), old),
    insiders: held(share(health.insiderBps, (text) => `Insiders hold ${text}`), old),
    bundled: held(share(health.bundledBps, (text) => `Bundled wallets hold ${text}`), old),
    liq: liquidityStat(liquidity, health),
    fees: held(fees !== null && health.feesUsd != null && health.feesUsd > 0 ? { text: fees, value: health.feesUsd, say: `${fees} in trading fees` } : undefined, old),
    pros: pros != null && pros > 0 ? { text: countText(pros), value: pros, say: `${plural(pros, "top trader holds", "top traders hold")} it` } : undefined,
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
    net: held(netStat(health.netUsd, period), health.old),
    top10: held(share(health.top10Bps, (text) => `Top 10 holders own ${text}`), health.old),
    dev: held(devStat(health), health.old),
    ...extraStats(row, health, liquidity),
  });
}

/** X followers in words ("48K followers", "1 follower"); absent when unknown or none. */
function followersText(count: number | null | undefined): string | undefined {
  return count != null && count > 0 ? `${count < 10_000 ? count.toLocaleString("en-US") : shortQty(count)} ${count === 1 ? "follower" : "followers"}` : undefined;
}

/** "4 launches · 1 graduated", "1 launch"; absent with no earlier launch. */
function launchesText(launches: number, graduated: number): string | undefined {
  if (launches <= 0) return undefined;
  return graduated > 0 ? `${plural(launches, "launch", "launches")} · ${graduated.toLocaleString("en-US")} graduated` : plural(launches, "launch", "launches");
}

/**
 * The creator line: the linked X handle, else the Blast callsign, else the wallet shortened (with
 * a copy control). Unknown creator (null, or absent from an older server) shows nothing.
 */
export function creatorView(creator: AppHomeCoin["creator"], madeFor?: AppHomeCoin["made_for"]): CoinCreator | undefined {
  if (!creator) return madeFor ? madeForView(madeFor) : undefined;
  const handle = creator.x_handle ? `@${creator.x_handle}` : creator.callsign;
  const name = handle ?? shortAddress(creator.address);
  const followers = followersText(creator.x_followers);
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

/**
 * A coin launched for an X account that has not claimed it yet: "for @handle", with that account's
 * followers and earlier launches. The server sends it only with a known handle, never a raw X id.
 */
function madeForView(madeFor: NonNullable<AppHomeCoin["made_for"]>): CoinCreator {
  const name = `@${madeFor.x_handle}`;
  const followers = followersText(madeFor.x_followers);
  const launches = launchesText(madeFor.launches, madeFor.graduated);
  const said = [`for ${name}`, ...(followers ? [followers] : []), ...(launches ? [`earlier ${launches.replace(" · ", ", ")}`] : [])];
  return {
    name,
    avatar: null,
    named: true,
    madeFor: true,
    ...(followers ? { followers } : {}),
    ...(launches ? { launches } : {}),
    say: said.join(", "),
  };
}
