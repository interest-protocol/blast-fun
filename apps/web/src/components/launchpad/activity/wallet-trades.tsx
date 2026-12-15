"use client";

import type { TraderProfilesWithReturns } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

const EMPTY: readonly ActivityRow[] = [];
const LaunchWallet = createContext<string | null>(null);
// Outside the coin tabs, a trade list always renders immediately.
export const TradeListRequested = createContext(true);
const WalletTrades = createContext(EMPTY);
type SellReturns = TraderProfilesWithReturns["sellReturns"];
const NO_RETURNS: SellReturns = {};
const WalletSellReturns = createContext(NO_RETURNS);
const PublishReturns = createContext<Dispatch<SetStateAction<SellReturns>> | null>(null);
const LatestActivityTrade = createContext<ActivityRow | null>(null);
type PublishedTrades = Readonly<{ rows: readonly ActivityRow[]; latestTrade: ActivityRow | null }>;
const EMPTY_TRADES: PublishedTrades = { rows: EMPTY, latestTrade: null };
const Publish = createContext<((trades: PublishedTrades) => void) | null>(null);

export function WalletTradesProvider({ deployer, children }: Readonly<{ deployer: string | null; children: ReactNode }>) {
  const [trades, setTrades] = useState(EMPTY_TRADES);
  const [returns, setReturns] = useState(NO_RETURNS);
  return <LaunchWallet.Provider value={deployer}>
    <Publish.Provider value={setTrades}>
      <LatestActivityTrade.Provider value={trades.latestTrade}>
        <PublishReturns.Provider value={setReturns}>
          <WalletSellReturns.Provider value={returns}>
            <WalletTrades.Provider value={trades.rows}>{children}</WalletTrades.Provider>
          </WalletSellReturns.Provider>
        </PublishReturns.Provider>
      </LatestActivityTrade.Provider>
    </Publish.Provider>
  </LaunchWallet.Provider>;
}

export function usePublishWalletTrades(rows: readonly ActivityRow[], latestTrade: ActivityRow | null = null) {
  const publish = useContext(Publish);
  useEffect(() => {
    publish?.({ rows, latestTrade });
  }, [publish, rows, latestTrade]);
  useEffect(() => () => publish?.(EMPTY_TRADES), [publish]);
}

export const useLaunchWallet = () => useContext(LaunchWallet);
export const useWalletTrades = () => useContext(WalletTrades);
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
