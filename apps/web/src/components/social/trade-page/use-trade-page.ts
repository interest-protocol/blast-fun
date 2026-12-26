"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

import { trendingPageOptions } from "../app-home/use-trending-page.ts";
import { useTrendingRead } from "../app-home/use-trending-read.ts";
import {
  followAddress, followForm, followWallet, openCoin, openingCoin, openSide, openTradePage, pickType, readTradeAddress, TRADE_PATH, writeTradeAddress,
  type TradePageState, type TradeSide, type TradeType,
} from "./trade-page-model.ts";
import { opensOn } from "./trade-money.ts";

const LAST_COIN = "blast.trade.last";

function onBackOrForward(change: () => void) {
  window.addEventListener("popstate", change);
  return () => window.removeEventListener("popstate", change);
}

/** The address this page stands at; null while another page is on its way in. */
const here = () => (window.location.pathname === TRADE_PATH ? window.location.search : null);

/**
 * The page's type, coin and side, in step with the address. A press sets both at once; Back, Forward and a link move the
 * address, and the page follows. While a press on the main button is not over (`held`) nothing on the page changes: it
 * catches up with the address and the wallet right after.
 */
export function useTradePage({ owner, held }: Readonly<{ /** Null signed out; undefined while the wallet is not known. */ owner: string | null | undefined; held: boolean }>) {
  // Next writes a link's address after it has rendered, and without an event. Its own params render again when it does.
  const params = useSearchParams();
  const search = useSyncExternalStore(onBackOrForward, here, () => params.toString());
  const [state, setState] = useState(() => openTradePage(readTradeAddress(params)));
  const followed = held || search === null ? state : followAddress(state, readTradeAddress(new URLSearchParams(search)));
  const current = held || owner === undefined ? followed : followWallet(followed, owner);
  if (current !== state) setState(current);

  const { type, coin } = current;
  useEffect(() => {
    if (coin === null) return;
    const search = here();
    if (search === null || readTradeAddress(new URLSearchParams(search)).coin !== null) return;
    // The coin the page chose itself: Back must find it too.
    window.history.replaceState(null, "", writeTradeAddress({ type, coin }));
  }, [type, coin]);
  useEffect(() => {
    if (held && coin !== null) writeBrowserStorage("local", LAST_COIN, coin);
  }, [held, coin]);

  const go = (next: TradePageState) => {
    if (next === current) return;
    setState(next);
    // Back goes to the last coin. A type is a tab, and a phone swipes through them: they are no steps to go back through.
    if (next.coin !== coin) window.history.pushState(null, "", writeTradeAddress(next));
    else if (next.type !== type) window.history.replaceState(null, "", writeTradeAddress(next));
  };
  /** A press elsewhere on the page. The form that is waiting for the wallet keeps its coin, side and type. */
  const press = (next: TradePageState) => { if (!held) go(next); };
  return {
    state: current,
    /** `side`: the one the type opens on; left out, the side stays. */
    pickType: (type: TradeType, side?: TradeSide) => press(pickType(side && coin !== null ? openSide(current, coin, side) : current, type)),
    openCoin: (coin: string) => press(openCoin(current, coin)),
    open: (coin: string, side: TradeSide) => press(openSide(current, coin, side)),
    openSide: (side: TradeSide) => { if (coin !== null) press(openSide(current, coin, side)); },
    /** The form changed its own coin or side. */
    followForm: (coin: string, side: TradeSide) => go(followForm(current, coin, side)),
    /** The coin of an address that names none. */
    start: (coin: string) => setState((state) => (state.coin === null ? openCoin(state, coin) : state)),
  } as const;
}

function lastCoin() {
  const coin = coinKey(readBrowserStorage("local", LAST_COIN));
  return coin !== null && opensOn(coin) ? coin : null;
}

const noChange = () => () => undefined;

/**
 * What the page opens on when its address names no coin (see `openingCoin`), or null while that is not known.
 * `holdings`: the wallet's coins, dearest first; undefined while they are read, null when there are none to read.
 */
function useOpeningCoin(needed: boolean, holdings: readonly string[] | null | undefined): string | null {
  // Undefined until this browser has been asked.
  const last = useSyncExternalStore<string | null | undefined>(noChange, lastCoin, () => undefined);
  const wanted = needed && last === null && holdings !== undefined && !holdings?.length;
  // Home's own Trending, so a trader who comes from there reads nothing again.
  const { read, failed } = useTrendingRead(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT, wanted));
  if (!needed || last === undefined) return null;
  const trending = read.data?.coins.flatMap((coin) => coinKey(coin.coin_type) ?? []);
  return openingCoin({ last, holdings, trending: trending ?? (failed ? null : undefined) });
}

/** The page, started on a coin when its address names none (`holdings`: see `useOpeningCoin`). */
export function useOpenedTradePage({ holdings, ...page }: Parameters<typeof useTradePage>[0] & Readonly<{ holdings: readonly string[] | null | undefined }>) {
  const { start, ...opened } = useTradePage(page);
  const waiting = opened.state.coin === null;
  const opening = useOpeningCoin(waiting, holdings);
  if (waiting && opening !== null) start(opening);
  return opened;
}
