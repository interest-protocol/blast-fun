"use client";

import type { TraderProfilesWithReturns } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

const EMPTY: readonly ActivityRow[] = [];
const LaunchWallet = createContext<string | null>(null);
const WalletTrades = createContext(EMPTY);
const NewestTrades = createContext(EMPTY);
type SellReturns = TraderProfilesWithReturns["sellReturns"];
const NO_RETURNS: SellReturns = {};
const WalletSellReturns = createContext(NO_RETURNS);
const PublishReturns = createContext<Dispatch<SetStateAction<SellReturns>> | null>(null);
const LatestActivityTrade = createContext<ActivityRow | null>(null);
type PublishedTrades = Readonly<{ rows: readonly ActivityRow[]; latestTrade: ActivityRow | null; newest: boolean }>;
const EMPTY_TRADES: PublishedTrades = { rows: EMPTY, latestTrade: null, newest: false };
const Publish = createContext<((trades: PublishedTrades) => void) | null>(null);

export function WalletTradesProvider({ deployer, children }: Readonly<{ deployer: string | null; children: ReactNode }>) {
  const [trades, setTrades] = useState(EMPTY_TRADES);
  const [returns, setReturns] = useState(NO_RETURNS);
  return <LaunchWallet.Provider value={deployer}>
    <Publish.Provider value={setTrades}>
      <LatestActivityTrade.Provider value={trades.latestTrade}>
        <PublishReturns.Provider value={setReturns}>
          <WalletSellReturns.Provider value={returns}>
            <WalletTrades.Provider value={trades.rows}>
              <NewestTrades.Provider value={trades.newest ? trades.rows : EMPTY}>{children}</NewestTrades.Provider>
            </WalletTrades.Provider>
          </WalletSellReturns.Provider>
        </PublishReturns.Provider>
      </LatestActivityTrade.Provider>
    </Publish.Provider>
  </LaunchWallet.Provider>;
}

/** `newest` says the rows start at the coin's newest trade: a list opened at a linked one starts there, and follows none after it. */
export function usePublishWalletTrades(rows: readonly ActivityRow[], latestTrade: ActivityRow | null = null, newest = true) {
  const publish = useContext(Publish);
  useEffect(() => {
    publish?.({ rows, latestTrade, newest });
  }, [publish, rows, latestTrade, newest]);
  useEffect(() => () => publish?.(EMPTY_TRADES), [publish]);
}

export const useLaunchWallet = () => useContext(LaunchWallet);
export const useWalletTrades = () => useContext(WalletTrades);
/** The same trades where they start at the coin's newest, and none where they do not. */
export const useNewestTrades = () => useContext(NewestTrades);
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
