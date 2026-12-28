import { readablePrice, readableUsd } from "#web/lib/market-format.ts";
import type { SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import type {
  HomeTraderResults,
  TraderHeldCoin,
} from "@blast/core/modules/social/contracts/trader-results.ts";
import {
  hasPublicPnl,
  type HomeTrader,
  type HomeTraderHolding,
} from "@blast/core/modules/social/contracts/home.ts";
import Decimal from "decimal.js";

export type Player = SmartMoneyScore & {
  wallet: string;
  realizedUsd: string;
  rank: number;
};
/**
 * A ranked account across the wallets it shares. It never carries an address,
 * and nothing derived from it may show how many wallets it shares.
 */
export type AccountPlayer = Pick<Player, "avatarUrl" | "rank"> & {
  wallet: null;
  callsign: string;
  name: string;
  /** The board figure; null when hidden or stale. */
  pnlUsd: string | null;
};
export const SCORE_LABEL = "PnL, all time";
/** A board row's account as the public profile names it. */
export type Account = Readonly<{
  name: string;
  handle: string | null;
  callsign: string | null;
  avatarUrl: string | null;
  path: string | null;
}>;
export function accountOf(trader: HomeTrader): Account {
  const actor = trader.actor;
  return actor.type === "account"
    ? {
        name: actor.display_name ?? "@" + actor.callsign,
        handle: actor.display_name ? "@" + actor.callsign : null,
        callsign: actor.callsign,
        avatarUrl: actor.avatar_url,
        path: actor.path,
      }
    : {
        name: actor.short,
        handle: null,
        callsign: null,
        avatarUrl: null,
        path: null,
      };
}

/** The holdings the account shares, largest first. */
export function shownHoldings(trader: HomeTrader): readonly HomeTraderHolding[] {
  return (trader.holdings_public ?? trader.portfolio.public)
    ? (trader.holdings ?? [])
    : [];
}

/**
 * What stands where an account's holdings would: it keeps them private, it has none left, or it never traded one (a
 * commitment not claimed yet moves no profit). Null when the holdings were not read, so nothing is claimed about them.
 */
export function noHoldings(trader: HomeTrader): "Private" | "Sold out" | "No coins" | null {
  if (!(trader.holdings_public ?? trader.portfolio.public)) return "Private";
  if (trader.holdings_total !== 0) return null;
  return Number(trader.portfolio.pnl_usd ?? 0) === 0 ? "No coins" : "Sold out";
}

export const STALE_PNL_MS = 15 * 60_000;
/**
 * When a row's figure is more than 15 minutes older than the page, the time it
 * was computed: "14:05 UTC", with the day when it is not the page's day and
 * the year when it is not the page's year.
 */
export function pnlAsOf(
  asOfMs: number | undefined,
  clockMs: number,
): { day: string | null; time: string } | null {
  if (asOfMs === undefined || clockMs - asOfMs <= STALE_PNL_MS) return null;
  const at = new Date(asOfMs).toISOString();
  const page = new Date(clockMs).toISOString();
  const time = at.slice(11, 16) + " UTC";
  if (at.slice(0, 10) === page.slice(0, 10)) return { day: null, time };
  const day = new Date(asOfMs).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: at.slice(0, 4) === page.slice(0, 4) ? undefined : "numeric",
    timeZone: "UTC",
  });
  return { day, time };
}

/** The sole rank-1 account, so a tie never reads as a change of leader. */
export function leaderOf(traders: readonly HomeTrader[]) {
  const first = traders.filter((t) => t.rank === 1);
  return first.length === 1 ? first[0] : undefined;
}

/** Whether another row on the page shares this row's rank. */
export function tied(trader: HomeTrader, traders: readonly HomeTrader[]) {
  return (
    trader.rank != null &&
    traders.some((t) => t !== trader && t.rank === trader.rank)
  );
}

/** The account behind a board row; undefined without a callsign. */
export function accountPlayer(t: HomeTrader, clockMs: number): AccountPlayer | undefined {
  const account = accountOf(t);
  if (!account.callsign) return;
  return {
    wallet: null,
    callsign: account.callsign,
    name: account.name,
    avatarUrl: account.avatarUrl,
    rank: t.rank ?? 0,
    pnlUsd:
      hasPublicPnl(t) && !pnlAsOf(t.pnl_as_of_ms, clockMs)
        ? t.portfolio.pnl_usd
        : null,
  };
}

/** A coin's price for one token and its market cap, now. */
export type CoinNow = Readonly<{ price: string | null; cap: number | null }>;
/** A held coin now: its market cap, and the one its bought part was bought at. */
export type HeldNow = TraderHeldCoin & Readonly<{ cap: number | null; entryCap: number | null }>;

/** One held coin at its price now. Without a price it keeps the value and result the server gave. */
function heldNow(coin: TraderHeldCoin, now: CoinNow | undefined): HeldNow {
  const price = now?.price;
  if (!price || Number(price) <= 0) return { ...coin, cap: now?.cap ?? null, entryCap: null };
  const worth = (atoms: string) => new Decimal(atoms).div(new Decimal(10).pow(coin.decimals)).times(price);
  const value_usd = worth(coin.balance).toFixed(2);
  const bought = worth(coin.bought);
  if (bought.isZero()) return { ...coin, value_usd, cap: now.cap, entryCap: null };
  const entryCap = new Decimal(now.cap ?? 0).times(coin.cost_usd).div(bought).toNumber();
  return { ...coin, value_usd, pnl_usd: bought.minus(coin.cost_usd).toFixed(2), cap: now.cap, entryCap: entryCap || null };
}

export type ResultsNow = ReturnType<typeof resultsNow>;
/**
 * An account's results at the prices now. Only the coins it holds move with a price, so the three
 * sums still add up to the figure. `usd` of the held coins counts every coin, listed or not.
 */
export function resultsNow({ wins, losses, holding }: HomeTraderResults, now: (coinType: string) => CoinNow | undefined) {
  const coins = holding.coins.map((coin) => heldNow(coin, now(coin.coin_type)));
  const moved = coins.reduce((sum, coin, i) => sum.plus(coin.pnl_usd).minus(holding.coins[i]!.pnl_usd), new Decimal(0));
  const usd = moved.plus(holding.usd).toFixed(2);
  return {
    wins,
    losses,
    holding: { ...holding, usd, coins },
    pnlUsd: Decimal.sum(wins.usd, losses.usd, usd).toFixed(2),
  };
}

const negativeZero = /^-0*(\.0*)?$/;
export function money(value: string | null, signed = true) {
  if (value == null) return "—";
  // A zero is never signed, "-0.00" included.
  const negative = value.startsWith("-") && !negativeZero.test(value);
  const text = readablePrice(value.replace(/^-/, ""));
  const exactCents = /^\d[\d,]*(\.\d)?$/.test(text)
    ? text + (text.includes(".") ? "0" : ".00")
    : text;
  return (
    (negative ? "−" : signed && Number(value) > 0 ? "+" : "") +
    "$" +
    exactCents
  );
}
export function compactPnl(value: string | null, signed = true) {
  if (value == null) return "—";
  const amount = new Decimal(value).abs();
  if (amount.isZero() || (amount.lt(1000) && amount.gte("0.01")))
    return money(value, signed);
  const sign = value.startsWith("-") ? "−" : signed ? "+" : "";
  return sign + readableUsd(amount.toFixed());
}
/** A figure read down the board: whole dollars from $1 up, so "+$1.1K" never stands over "+$938.18". The exact one shows on hover. */
export function boardPnl(value: string | null, signed = true) {
  const amount = value === null ? null : new Decimal(value).toDecimalPlaces(0);
  if (amount === null || amount.abs().lt(1) || new Decimal(value!).abs().lt(1)) return compactPnl(value, signed);
  const sign = amount.isNegative() ? "−" : signed ? "+" : "";
  return sign + (amount.abs().lt(1000) ? "$" + amount.abs().toFixed() : readableUsd(amount.abs().toFixed()));
}
/** A sale's return to two places: "+342.26%", "−15.15%". */
export function saleReturn(pct: string | null): string | null {
  if (!pct) return null;
  const text = Math.abs(Number(pct)).toLocaleString("en-US", { maximumFractionDigits: 2 }) + "%";
  if (text === "0%") return text;
  return (Number(pct) > 0 ? "+" : "−") + text;
}
/** What a result is of its cost, for `saleReturn`; null for coins that cost nothing. */
export function returnOn(pnlUsd: string, costUsd: string): string | null {
  return Number(costUsd) > 0 ? new Decimal(pnlUsd).div(costUsd).times(100).toString() : null;
}
