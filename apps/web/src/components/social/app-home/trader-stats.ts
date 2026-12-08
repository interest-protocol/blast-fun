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
}>;

/**
 * The lane feed's holder-health fields, by the names the lane-feed session fixed (blast-fun#375 and
 * its follow-up). `LiveStat` in this base has none of them, so they are read as optional extras and
 * each one is absent until the feed sends it. Shares are basis points; quote amounts are decimal
 * strings of quote atoms (SUI mist), converted to dollars here.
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

/**
 * The one place the live feed's holder health enters Home. Each field is optional: a missing one
 * shows nothing. Net flow and fees need the quote's dollar rate (`rate`); without one they stay
 * hidden rather than show a guess.
 */
export function traderHealthOf(stat: (LiveStat & FeedHealth) | undefined, window: HomeWindow, rate: QuoteRate = null): TraderHealth {
  if (!stat) return {};
  return {
    ...(stat.dev && { devBps: stat.dev.bps, devSold: stat.dev.sold }),
    ...(stat.top10Bps !== undefined && { top10Bps: stat.top10Bps }),
    ...(stat.sniperBps !== undefined && { sniperBps: stat.sniperBps }),
    ...(stat.insiderBps !== undefined && { insiderBps: stat.insiderBps }),
    ...(stat.bundledBps !== undefined && { bundledBps: stat.bundledBps }),
    netUsd: quoteUsd(stat.netQuote?.[window], rate),
    feesUsd: quoteUsd(stat.feesQuote, rate),
  };
}

const SPOKEN: Readonly<Record<HomeWindow, string>> = { "5m": "5 minutes", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };

type StatFigures = Readonly<{
  window: HomeWindow;
  /** Physical DEX swaps in the window, when counted. */
  dexTrades: number | null;
  /** Buys and sells in the window (DEX sides, else the tracked tape). */
  sides?: Readonly<{ buys: number; sells: number }>;
  health?: TraderHealth;
  /** The pool liquidity as shown, with its dollars for sorting. */
  liquidity?: Readonly<{ text: string; label: string; usd: number }>;
}>;

function share(bps: number | null | undefined, say: (text: string) => string): CoinStat | undefined {
  const text = shareText(bps);
  return text === null || bps == null ? undefined : { text, value: bps, say: say(text) };
}

function dollars(usd: number | null | undefined): string | null {
  if (usd == null || !Number.isFinite(usd) || usd === 0) return null;
  const text = readableUsd(Math.abs(usd).toFixed(2));
  return text === "—" ? null : text;
}

/** The trader stats a coin has right now; a stat with nothing to say is left out. */
export function coinStatsOf(row: Pick<AppHomeCoin, "pro_traders">, { window, dexTrades, sides, health = {}, liquidity }: StatFigures): CoinStats {
  const period = SPOKEN[window];
  const stats: Partial<Record<keyof CoinStats, CoinStat>> = {};
  const total = sides ? sides.buys + sides.sells : dexTrades;
  if (total !== null && total > 0) {
    const counted = `${total.toLocaleString("en-US")} trades in the last ${period}`;
    stats.tx = {
      text: shortQty(total), value: total,
      say: sides ? `${counted}: ${sides.buys.toLocaleString("en-US")} buys, ${sides.sells.toLocaleString("en-US")} sells` : counted,
    };
  }
  const net = dollars(health.netUsd);
  if (net !== null && health.netUsd != null) {
    const up = health.netUsd > 0;
    stats.net = { text: `${up ? "+" : "−"}${net}`, value: health.netUsd, tone: up ? "up" : "down", say: `Net ${up ? "buying" : "selling"} ${net} in the last ${period}` };
  }
  const top10 = share(health.top10Bps, (text) => `Top 10 holders own ${text}`);
  if (top10) stats.top10 = top10;
  const dev = health.devSold === true
    ? { text: "Dev sold", value: health.devBps ?? 0, sold: true as const, say: "The dev has sold" }
    : share(health.devBps, (text) => `The dev holds ${text}`);
  if (dev) stats.dev = dev;
  const snipers = share(health.sniperBps, (text) => `Snipers hold ${text}`);
  if (snipers) stats.snipers = snipers;
  const insiders = share(health.insiderBps, (text) => `Insiders hold ${text}`);
  if (insiders) stats.insiders = insiders;
  const bundled = share(health.bundledBps, (text) => `Bundled wallets hold ${text}`);
  if (bundled) stats.bundled = bundled;
  if (liquidity && liquidity.usd > 0) stats.liq = { text: liquidity.text, value: liquidity.usd, say: liquidity.label };
  const fees = dollars(health.feesUsd);
  if (fees !== null && health.feesUsd != null && health.feesUsd > 0) stats.fees = { text: fees, value: health.feesUsd, say: `${fees} in trading fees` };
  const pros = row.pro_traders;
  if (pros != null && pros > 0) stats.pros = { text: shortQty(pros), value: pros, say: `${pros.toLocaleString("en-US")} top traders hold it` };
  return stats;
}

/**
 * The creator line: the linked X handle, else the Blast callsign, else the wallet shortened (with
 * a copy control). Unknown creator (null, or absent from an older server) shows nothing.
 */
export function creatorView(creator: AppHomeCoin["creator"]): CoinCreator | undefined {
  if (!creator) return undefined;
  const handle = creator.x_handle ? `@${creator.x_handle}` : creator.callsign;
  const name = handle ?? shortAddress(creator.address);
  const followers = creator.x_followers != null && creator.x_followers > 0 ? shortQty(creator.x_followers) : undefined;
  const launches = creator.launches > 0
    ? creator.graduated > 0 ? `${creator.launches} · ${creator.graduated} grad` : String(creator.launches)
    : undefined;
  const said = [
    `by ${handle ?? "wallet " + name}`,
    ...(followers ? [`${followers} followers`] : []),
    ...(creator.launches > 0 ? [`${creator.launches} earlier ${creator.launches === 1 ? "launch" : "launches"}${creator.graduated > 0 ? `, ${creator.graduated} graduated` : ""}`] : []),
  ];
  return {
    name,
    avatar: creator.avatar_url,
    address: creator.address,
    named: handle !== null,
    ...(followers ? { followers, followersValue: creator.x_followers ?? 0 } : {}),
    ...(launches ? { launches } : {}),
    say: said.join(", "),
  };
}
