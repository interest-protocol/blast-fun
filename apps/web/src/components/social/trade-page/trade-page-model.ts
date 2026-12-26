/*
 * What the Trade page is on: a type, a coin and a side. The address holds the type and the coin, so Back, a reload and a
 * shared link open the same thing. Everything here is plain data; `use-trade-page.ts` keeps it in step with the browser.
 */
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { createKeptAmounts, type KeptAmounts } from "../trade/kept-amounts.ts";

export const TRADE_PATH = "/trade";
export const TRADE_TYPES = ["swap", "limit", "dca"] as const;
export type TradeType = (typeof TRADE_TYPES)[number];
export const TRADE_NAMES: Readonly<Record<TradeType, string>> = { swap: "Swap", limit: "Limit", dca: "DCA" };
export const ORDER_TITLES = { limit: "Limit order", dca: "DCA" } as const;
export type TradeSide = "buy" | "sell";
/** Which coins stand beside the swap form. */
export type CoinList = "portfolio" | "following";
export const COIN_LISTS = [{ value: "portfolio", label: "Portfolio" }, { value: "following", label: "Following" }] as const;

/** `coin` is a coin type in its one spelling (`coinKey`), or null when the address names none. */
export type TradeAddress = Readonly<{ type: TradeType; coin: string | null }>;

export type TradePageState = TradeAddress & Readonly<{
  side: TradeSide;
  /** One form. A new number starts it again from what was kept for its coin and side. */
  session: number;
  /** The wallet the typed amounts belong to; null before one is known. */
  owner: string | null;
  amounts: KeptAmounts;
}>;

export function readTradeAddress(params: Pick<URLSearchParams, "get">): TradeAddress {
  return { type: TRADE_TYPES.find((type) => type === params.get("type")) ?? "swap", coin: coinKey(params.get("coin")) };
}

export function writeTradeAddress({ type, coin }: TradeAddress): string {
  const params = new URLSearchParams();
  if (type !== "swap") params.set("type", type);
  if (coin !== null) params.set("coin", coin);
  const query = params.toString();
  return query ? `${TRADE_PATH}?${query}` : TRADE_PATH;
}

export const openTradePage = (address: TradeAddress): TradePageState =>
  ({ ...address, side: "buy", session: 0, owner: null, amounts: createKeptAmounts() });

/** Back, Forward or a link: the page goes where the address points. One that names no coin leaves the coin alone. */
export function followAddress(state: TradePageState, { type, coin }: TradeAddress): TradePageState {
  const next = coin === null ? state : openCoin(state, coin);
  return pickType(next, type);
}

export function pickType(state: TradePageState, type: TradeType): TradePageState {
  return type === state.type ? state : { ...state, type };
}

/** Another coin opens on Buy. The one that is open stays as the trader left it. */
export function openCoin(state: TradePageState, coin: string): TradePageState {
  return coin === state.coin ? state : openSide(state, coin, "buy");
}

/** A row, Buy more or Sell: the form starts on that coin and side, with what was typed there before. */
export function openSide(state: TradePageState, coin: string, side: TradeSide): TradePageState {
  if (coin === state.coin && side === state.side) return state;
  return { ...state, coin, side, session: state.session + 1 };
}

/** The form itself changed its coins, so it goes on as it is. */
export function followForm(state: TradePageState, coin: string, side: TradeSide): TradePageState {
  return coin === state.coin && side === state.side ? state : { ...state, coin, side };
}

/** Amounts typed before the wallet was known go on in it. They never go from one wallet to another. */
export function followWallet(state: TradePageState, owner: string | null): TradePageState {
  if (owner === state.owner) return state;
  if (state.owner === null) return { ...state, owner };
  return { ...state, owner, session: state.session + 1, amounts: createKeptAmounts() };
}

/** A list the opening coin may come from: undefined while it is read, null when it could not be. */
type Read = readonly string[] | null | undefined;

/**
 * The coin of an address that names none: the one last traded here, else the largest holding, else the top of Trending.
 * Null while the read that decides is still out. With no list to choose from it is SUI, which every wallet can trade.
 */
export function openingCoin({ last, holdings, trending }: Readonly<{ last: string | null; holdings: Read; trending: Read }>): string | null {
  if (last !== null) return last;
  if (holdings === undefined) return null;
  if (holdings?.length) return holdings[0]!;
  if (trending === undefined) return null;
  return trending?.[0] ?? SUI_COIN_TYPE;
}
