"use client";

import { useSearchParams } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { trendingPageOptions } from "../app-home/use-trending-page.ts";
import { useTrendingRead } from "../app-home/use-trending-read.ts";
import {
  followAddress, followForm, followWallet, openCoin, openingCoin, openSide, openTradePage, readTradeAddress, TRADE_PATH, writeTradeAddress,
  type TradePageState, type TradeSide,
} from "./trade-page-model.ts";

function onBackOrForward(change: () => void) {
  window.addEventListener("popstate", change);
  return () => window.removeEventListener("popstate", change);
}

/** The address this page stands at; null while another page is on its way in. */
const here = () => (window.location.pathname === TRADE_PATH ? window.location.search : null);

/** Marks the history entry of a coin that was opened from the overview: the way back is the browser's own. */
const FROM_OVERVIEW = "portfolioOverview";

/**
 * The page's coin and side, in step with the address. An address without a coin is the overview, whose forms still have a
 * coin; one that names a coin is that coin's view. Opening it from the overview is a step the browser's Back undoes, and
 * going from coin to coin writes over the address, so Back never walks those again.
 * While a press on the main button is not over (`held`) nothing on the page changes: it catches up right after.
 */
export function useTradePage({ owner, held, sheets }: Readonly<{ /** Null signed out; undefined while the wallet is not known. */ owner: string | null | undefined; held: boolean; /** A phone opens a coin in a sheet over the overview, which is no step in the history. */ sheets: boolean }>) {
  // Next writes a link's address after it has rendered, and without an event. Its own params render again when it does.
  const params = useSearchParams();
  const search = useSyncExternalStore(onBackOrForward, here, () => params.toString());
  const [state, setState] = useState(() => openTradePage(readTradeAddress(params)));
  const followed = held || search === null ? state : followAddress(state, readTradeAddress(new URLSearchParams(search)));
  const current = held || owner === undefined ? followed : followWallet(followed, owner);
  if (current !== state) setState(current);

  const { coin } = current;
  const [viewing, setViewing] = useState(() => readTradeAddress(params).coin !== null);
  const asked = search === null ? viewing : readTradeAddress(new URLSearchParams(search)).coin !== null;
  if (!held && asked !== viewing) setViewing(asked);

  const go = (next: TradePageState) => {
    if (next === current) return;
    setState(next);
    // The overview stays the overview, whatever coin its form is on.
    if (next.coin !== coin && viewing) window.history.replaceState(window.history.state, "", writeTradeAddress(next));
  };
  const view = (coin: string) => {
    if (held) return;
    const [next, address] = [openCoin(current, coin), writeTradeAddress({ coin })];
    if (viewing || sheets) window.history.replaceState(window.history.state, "", address);
    else window.history.pushState({ ...window.history.state, [FROM_OVERVIEW]: true }, "", address);
    setState(next);
    setViewing(true);
  };
  const overview = () => {
    if (held) return;
    if (window.history.state?.[FROM_OVERVIEW]) return window.history.back();
    window.history.replaceState(window.history.state, "", TRADE_PATH);
    setViewing(false);
  };
  /** A press elsewhere on the page. The form that is waiting for the wallet keeps its coin and side. */
  const press = (next: TradePageState) => { if (!held) go(next); };
  return {
    state: current,
    /** The address names a coin: its own view, and not the overview. */
    viewing,
    /** Opens a coin's view. */
    view,
    /** Back to the overview. */
    overview,
    openCoin: (coin: string) => press(openCoin(current, coin)),
    open: (coin: string, side: TradeSide) => press(openSide(current, coin, side)),
    openSide: (side: TradeSide) => { if (coin !== null) press(openSide(current, coin, side)); },
    /** The form changed its own coin or side. */
    followForm: (coin: string, side: TradeSide) => go(followForm(current, coin, side)),
    /** The coin of an address that names none. */
    start: (coin: string) => setState((state) => (state.coin === null ? openCoin(state, coin) : state)),
  } as const;
}

/**
 * What the page opens on when its address names no coin (see `openingCoin`), or null while that is not known.
 * `board`: the coins of the wallet's orders and holdings in their order; undefined while they are read, null without any.
 */
function useOpeningCoin(needed: boolean, board: readonly string[] | null | undefined): string | null {
  const wanted = needed && board !== undefined && !board?.length;
  // Home's own Trending, so a trader who comes from there reads nothing again.
  const { read, failed } = useTrendingRead(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT, wanted));
  if (!needed) return null;
  const trending = read.data?.coins.flatMap((coin) => coinKey(coin.coin_type) ?? []);
  return openingCoin({ board, trending: trending ?? (failed ? null : undefined) });
}

/** The page, started on a coin when its address names none (`board`: see `useOpeningCoin`). */
export function useOpenedTradePage({ board, ...page }: Parameters<typeof useTradePage>[0] & Readonly<{ board: readonly string[] | null | undefined }>) {
  const { start, ...opened } = useTradePage(page);
  const waiting = opened.state.coin === null;
  const opening = useOpeningCoin(waiting, board);
  if (waiting && opening !== null) start(opening);
  return opened;
}
