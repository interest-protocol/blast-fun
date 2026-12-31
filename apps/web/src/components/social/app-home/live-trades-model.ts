/*
 * Home's Live panel as decisions: which trades it lists, in what order, and what one row says.
 * `use-live-trades.ts` brings the trades: the day's newest from the server, each one that lands while
 * Home is open, and the last one the board knows of on a coin that has been quiet for longer.
 */
import { ago, agoText, shortAddress } from "@blast/core/lib/format.ts";
import { hasSlur } from "@blast/core/modules/social/create/coin-text-policy.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeActivityStreamEvent, HomeFollowingResponse } from "@blast/core/modules/social/contracts/home.ts";
import type { SideTrade } from "#web/components/blast-ui/blocks/home/desktop/SidePanels.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { numberDecimal, readableUsd, readableUsdWhole } from "#web/lib/market-format.ts";
import { isTestQuoteType } from "#web/lib/test-launches.ts";

import type { TapeNames } from "../buy-alerts/tape-names.ts";
import { amountText, homeCoinHref } from "../coin-home/home-model.ts";
import { statKey } from "./app-home-live.ts";

type LiveCoin = Pick<AppHomeCoin, "coin_type" | "presale_id" | "symbol" | "name" | "icon_url">;

/** One trade. A transaction that filled in parts is one trade. */
export type LiveTrade = Readonly<{
  /** The transaction, its coin and its side: the same for a trade that landed live and for the server's row of it. */
  id: string;
  atMs: number;
  side: "buy" | "sell" | "join";
  usd: number | null;
  /** What was paid or received in its own coin, for a trade with no dollar price. */
  native: string | null;
  /** The trader's public account, or the wallet when no account names it; neither on a trade nobody reported a trader for. */
  account?: Readonly<{ callsign: string; avatar: string | null }>;
  wallet?: string;
  /** The indexer's own row for this trade, which a name read asks by. */
  position?: string;
  coin: LiveCoin;
  /** The coin's market cap at that trade. */
  capUsd: number | null;
}>;

/** What the panel keeps of the trades that landed: more than it lists, so Following has older ones to show. */
export const LIVE_KEPT = 200;
export const LIVE_SHOWN = 40;
/** A row of either read: everyone's newest trades, or the ones by people the viewer follows. */
type ReadEvent = HomeActivityStreamEvent | Extract<HomeFollowingResponse, { mode: "tape" }>["events"][number];
const SIDES = { trade_buy: "buy", trade_sell: "sell", presale_commit: "join" } as const;

/** `checkpoint:slot` of an event cursor, with the coin and the side. */
export function liveTradeId(cursor: string, coinType: string, side: LiveTrade["side"]): string {
  return `${cursor.split(":", 2).join(":")}|${statKey(coinType)}|${side}`;
}

/** Whole tokens a coin has in circulation, by coin, from the rows the board shows. */
export type SupplyOf = (coinType: string) => number | null;

/** A row's circulating supply in whole tokens. */
export function circulating(row: Pick<AppHomeCoin, "live_inputs" | "decimals">): number | null {
  const atoms = Number(row.live_inputs?.circulating_supply ?? 0);
  return atoms > 0 ? atoms / 10 ** row.decimals : null;
}

function capAt(event: ReadEvent, supply: number | null): number | null {
  if ("market_cap_usd" in event) return event.market_cap_usd === null ? null : Number(event.market_cap_usd);
  const usd = Number(event.quote?.usd ?? 0);
  const tokens = Number(event.tokens ?? 0) / 10 ** event.coin.decimals;
  return supply !== null && usd > 0 && tokens > 0 && event.kind !== "presale_commit" ? usd / tokens * supply : null;
}

/** Whether Home lists the coin at all, as its lanes decide it. */
const listed = (coin: Pick<LiveCoin, "name" | "symbol">, quoteType?: string | null) => !hasSlur(coin) && !isTestQuoteType(quoteType);

/** The server's newest trades, each transaction once: its parts add up. */
export function readTrades(events: readonly ReadEvent[], supplyOf: SupplyOf): readonly LiveTrade[] {
  const trades = new Map<string, LiveTrade>();
  for (const event of events) {
    if (event.kind === "presale_claim" || !listed(event.coin, event.quote?.quote_type)) continue;
    const side = SIDES[event.kind];
    const id = liveTradeId(event.activity_id, event.coin.coin_type, side);
    const usd = event.quote?.usd == null ? null : Number(event.quote.usd);
    const part = trades.get(id);
    if (part) {
      trades.set(id, { ...part, usd: part.usd === null || usd === null ? null : part.usd + usd });
      continue;
    }
    trades.set(id, {
      id, side, usd, atMs: event.occurred_at_ms, position: event.activity_id,
      native: event.quote && amountText(event.quote),
      ...(event.actor.type === "account"
        ? { account: { callsign: event.actor.callsign, avatar: event.actor.avatar_url } }
        : { wallet: event.actor.address }),
      coin: event.coin, capUsd: capAt(event, supplyOf(event.coin.coin_type)),
    });
  }
  return [...trades.values()];
}

/** The last trade the board knows on each of its coins. Its trader is not in that read. */
export function boardTrades(rows: readonly AppHomeCoin[]): readonly LiveTrade[] {
  return rows.flatMap((row) => {
    const last = row.last_trade;
    if (!last?.side || !listed(row, row.quote.type)) return [];
    return [{
      id: `last|${statKey(row.coin_type)}`, side: last.side, atMs: last.at_ms, usd: last.usd === null ? null : Number(last.usd),
      native: null, coin: row, capUsd: null,
    }];
  });
}

/** A new trade at the front of what has landed. A later report of the same trade can only add its trader. */
export function landTrade(landed: readonly LiveTrade[], trade: LiveTrade): readonly LiveTrade[] {
  const at = landed.findIndex(({ id }) => id === trade.id);
  if (at < 0) return [trade, ...landed].slice(0, LIVE_KEPT);
  const known = landed[at]!;
  const usd = Math.max(known.usd ?? 0, trade.usd ?? 0) || null;
  if (usd === known.usd && (known.wallet || !trade.wallet)) return landed;
  return landed.with(at, { ...known, usd, wallet: known.wallet ?? trade.wallet, position: known.position ?? trade.position });
}

/**
 * Every trade the panel knows, newest first. The server's row of a trade wins over the one that landed: it
 * names the trader and adds up every part. A coin's last trade from the board stands only where neither has a
 * trade of that coin at least as new.
 */
export function mergeTrades(read: readonly LiveTrade[], landed: readonly LiveTrade[], board: readonly LiveTrade[]): readonly LiveTrade[] {
  const trades = new Map<string, LiveTrade>();
  for (const trade of landed) trades.set(trade.id, trade);
  for (const trade of read) {
    const live = trades.get(trade.id);
    trades.set(trade.id, { ...trade, wallet: trade.wallet ?? live?.wallet, capUsd: trade.capUsd ?? live?.capUsd ?? null });
  }
  const newest = new Map<string, number>();
  for (const { coin, atMs } of trades.values()) {
    const key = statKey(coin.coin_type);
    newest.set(key, Math.max(newest.get(key) ?? 0, atMs));
  }
  const older = board.filter(({ coin, atMs }) => (newest.get(statKey(coin.coin_type)) ?? 0) < atMs);
  return [...trades.values(), ...older].sort((a, b) => b.atMs - a.atMs || (a.id < b.id ? 1 : -1));
}

export type Followed = Readonly<{ people: TapeNames["people"]; coins: ReadonlySet<string> }>;

/** Only the trades of people the viewer follows, and of coins the viewer follows. */
export function followedTrades(trades: readonly LiveTrade[], { people, coins }: Followed): readonly LiveTrade[] {
  const names = new Set([...people.values()].map(({ callsign }) => callsign));
  const keys = new Set([...coins].map(statKey));
  return trades.filter(({ wallet, account, coin }) =>
    (wallet !== undefined && people.has(wallet)) || (account !== undefined && names.has(account.callsign))
    || keys.has(statKey(coin.coin_type)) || (coin.presale_id !== null && keys.has(statKey(coin.presale_id))));
}

export function whoOf(trade: LiveTrade, names: TapeNames): SideTrade["who"] {
  const named = trade.account
    ?? (trade.position === undefined ? undefined : names.trades.get(trade.position))
    ?? (trade.wallet === undefined ? undefined : names.people.get(trade.wallet));
  if (named) return { name: named.callsign, src: named.avatar, toneKey: named.callsign, href: profilePath(named.callsign) };
  return trade.wallet === undefined ? null : { name: shortAddress(trade.wallet, 4, 4), toneKey: trade.wallet, href: `/wallet/${trade.wallet}` };
}

/** What the trade was worth in dollars, else what was paid in its own coin. */
export function worthOf({ usd, native }: Pick<LiveTrade, "usd" | "native">): string | null {
  return usd !== null && usd > 0 ? readableUsd(numberDecimal(usd)) : native;
}

const DID = { buy: "bought", sell: "sold", join: "joined with" } as const;

/** A row as the panel draws it. `hides`: the viewer hides their amounts, and this trade is or may be theirs. */
export function sideTrade(trade: LiveTrade, names: TapeNames, nowMs: number, hides: (who: string | null) => boolean): SideTrade {
  const who = whoOf(trade, names);
  const amount = hides(trade.account?.callsign ?? trade.wallet ?? null) ? null : worthOf(trade);
  const cap = trade.capUsd === null ? null : readableUsdWhole(numberDecimal(trade.capUsd));
  const { coin } = trade;
  return {
    id: trade.id, side: trade.side, who, amount, cap, age: ago(trade.atMs, nowMs),
    coin: { symbol: coin.symbol, logo: coin.icon_url, toneKey: coin.coin_type, href: homeCoinHref({ ...coin, launch_id: coin.coin_type })! },
    label: `${who?.name ?? "Someone"} ${DID[trade.side]}${amount ? ` ${amount}` : ""} of ${coin.symbol}${cap ? ` at ${cap} market cap` : ""}, ${agoText(trade.atMs, nowMs)}`,
  };
}
