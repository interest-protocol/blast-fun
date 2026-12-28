/*
 * What the Portfolio page is on: a coin, and the side its next form opens on. The address holds the coin, so a reload and
 * a shared link open the same one. Everything here is plain data; `use-trade-page.ts` keeps it in step with the browser.
 */
import { SOCIAL_PAGE_PATHS } from "@blast/core/lib/social-page-routes.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { createKeptAmounts, type KeptAmounts } from "../trade/kept-amounts.ts";

export const TRADE_PATH = SOCIAL_PAGE_PATHS.portfolio;
export type OrderType = "limit" | "dca";
export const ORDER_NAMES: Readonly<Record<OrderType, string>> = { limit: "Limit", dca: "DCA" };
export const ORDER_TITLES: Readonly<Record<OrderType, string>> = { limit: "Limit order", dca: "DCA" };
export type TradeSide = "buy" | "sell";

/** `coin` is a coin type in its one spelling (`coinKey`), or null when the address names none. */
export type TradeAddress = Readonly<{ coin: string | null }>;

export type TradePageState = TradeAddress & Readonly<{
  side: TradeSide;
  /** One form. A new number starts it again from what was kept for its coin and side. */
  session: number;
  /** The wallet the typed amounts belong to; null before one is known. */
  owner: string | null;
  amounts: KeptAmounts;
}>;

export function readTradeAddress(params: Pick<URLSearchParams, "get">): TradeAddress {
  return { coin: coinKey(params.get("coin")) };
}

export function writeTradeAddress({ coin }: TradeAddress): string {
  return coin === null ? TRADE_PATH : `${TRADE_PATH}?${new URLSearchParams({ coin })}`;
}

export const openTradePage = (address: TradeAddress): TradePageState =>
  ({ ...address, side: "buy", session: 0, owner: null, amounts: createKeptAmounts() });

/** Back, Forward or a link: the page goes where the address points. One that names no coin leaves the coin alone. */
export function followAddress(state: TradePageState, { coin }: TradeAddress): TradePageState {
  return coin === null ? state : openCoin(state, coin);
}

/** Another coin opens on Buy. The one that is open stays as the trader left it. */
export function openCoin(state: TradePageState, coin: string): TradePageState {
  return coin === state.coin ? state : openSide(state, coin, "buy");
}

/** A row or Sell: the form starts on that coin and side, with what was typed there before. */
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
 * The coin of an address that names none: the first thing on the board, else the top of Trending. Null while the read that
 * decides is still out. With no list to choose from it is SUI, which every wallet can trade.
 */
export function openingCoin({ board, trending }: Readonly<{ board: Read; trending: Read }>): string | null {
  if (board === undefined) return null;
  if (board?.length) return board[0]!;
  if (trending === undefined) return null;
  return trending?.[0] ?? SUI_COIN_TYPE;
}
