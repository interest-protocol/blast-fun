"use client";

import type { TraderProfilesWithReturns } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

const EMPTY: readonly ActivityRow[] = [];
const LaunchWallet = createContext<string | null>(null);
export const WalletTrades = createContext(EMPTY);
const NewestTrades = createContext(EMPTY);
const TradesListed = createContext(true);
const TradesPending = createContext(false);
type SellReturns = TraderProfilesWithReturns["sellReturns"];
const NO_RETURNS: SellReturns = {};
const WalletSellReturns = createContext(NO_RETURNS);
const PublishReturns = createContext<Dispatch<SetStateAction<SellReturns>> | null>(null);
const LatestActivityTrade = createContext<ActivityRow | null>(null);
type PublishedTrades = Readonly<{ rows: readonly ActivityRow[]; latestTrade: ActivityRow | null; newest: boolean; answered: boolean }>;
const EMPTY_TRADES: PublishedTrades = { rows: EMPTY, latestTrade: null, newest: false, answered: false };
const Publish = createContext<((trades: PublishedTrades) => void) | null>(null);

/** `listed`: a trade list under it publishes its rows. The Trade page draws the chart without one. */
export function WalletTradesProvider({ deployer, listed = true, children }: Readonly<{ deployer: string | null; listed?: boolean; children: ReactNode }>) {
  const [trades, setTrades] = useState(EMPTY_TRADES);
  const [returns, setReturns] = useState(NO_RETURNS);
  return <LaunchWallet.Provider value={deployer}>
    <Publish.Provider value={setTrades}>
      <LatestActivityTrade.Provider value={trades.latestTrade}>
        <PublishReturns.Provider value={setReturns}>
          <WalletSellReturns.Provider value={returns}>
            <WalletTrades.Provider value={trades.rows}>
              <NewestTrades.Provider value={trades.newest ? trades.rows : EMPTY}>
                <TradesListed.Provider value={listed}>
                  <TradesPending.Provider value={listed && !trades.answered}>{children}</TradesPending.Provider>
                </TradesListed.Provider>
              </NewestTrades.Provider>
            </WalletTrades.Provider>
          </WalletSellReturns.Provider>
        </PublishReturns.Provider>
      </LatestActivityTrade.Provider>
    </Publish.Provider>
  </LaunchWallet.Provider>;
}

/** `newest` says the rows start at the coin's newest trade: a list opened at a linked one starts there, and follows none after it.
 * `answered`: the list's first read is over; until then `rows` holds live trades at most. */
export function usePublishWalletTrades(rows: readonly ActivityRow[], latestTrade: ActivityRow | null = null, newest = true, answered = true) {
  const publish = useContext(Publish);
  useEffect(() => {
    publish?.({ rows, latestTrade, newest, answered });
  }, [publish, rows, latestTrade, newest, answered]);
  useEffect(() => () => publish?.(EMPTY_TRADES), [publish]);
}

export const useLaunchWallet = () => useContext(LaunchWallet);
export const useWalletTrades = () => useContext(WalletTrades);
/** The same trades where they start at the coin's newest, and none where they do not. */
export const useNewestTrades = () => useContext(NewestTrades);
/** Whether a trade list will come at all, so a chart knows if it is worth a wait. */
export const useTradesListed = () => useContext(TradesListed);
/** Whether the page's trade list is still on its first read. */
export const useTradesPending = () => useContext(TradesPending);
export const useLatestActivityTrade = () => useContext(LatestActivityTrade);

/** The chart card follows the same visible results as Trades, with no lookup per marker. */
export function usePublishWalletSellReturns(returns: SellReturns) {
  const publish = useContext(PublishReturns);
  useEffect(() => {
    publish?.((current) => replaceEqualDeep(current, returns));
  }, [publish, returns]);
  useEffect(() => () => publish?.(NO_RETURNS), [publish]);
}

export const useWalletSellReturns = () => useContext(WalletSellReturns);
