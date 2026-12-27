"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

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

/**
 * The page's coin and side, in step with the address. A press sets both at once; a link moves the address, and the page
 * follows. Stepping through the board writes over the address, so Back leaves the page and never walks the steps again.
 * While a press on the main button is not over (`held`) nothing on the page changes: it catches up right after.
 */
export function useTradePage({ owner, held }: Readonly<{ /** Null signed out; undefined while the wallet is not known. */ owner: string | null | undefined; held: boolean }>) {
  // Next writes a link's address after it has rendered, and without an event. Its own params render again when it does.
  const params = useSearchParams();
  const search = useSyncExternalStore(onBackOrForward, here, () => params.toString());
  const [state, setState] = useState(() => openTradePage(readTradeAddress(params)));
  const followed = held || search === null ? state : followAddress(state, readTradeAddress(new URLSearchParams(search)));
  const current = held || owner === undefined ? followed : followWallet(followed, owner);
  if (current !== state) setState(current);

  const { coin } = current;
  useEffect(() => {
    if (coin === null) return;
    const search = here();
    if (search === null || readTradeAddress(new URLSearchParams(search)).coin !== null) return;
    // The coin the page chose itself: Back must find it too.
    window.history.replaceState(null, "", writeTradeAddress({ coin }));
  }, [coin]);

  const go = (next: TradePageState) => {
    if (next === current) return;
    setState(next);
    if (next.coin !== coin) window.history.replaceState(window.history.state, "", writeTradeAddress(next));
  };
  /** A press elsewhere on the page. The form that is waiting for the wallet keeps its coin and side. */
  const press = (next: TradePageState) => { if (!held) go(next); };
  return {
    state: current,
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
