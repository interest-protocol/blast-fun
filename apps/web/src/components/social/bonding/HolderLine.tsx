"use client";

import { useContext } from "react";
import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useHeldCoin } from "#web/components/launchpad/trade/held-balance.tsx";
import { walletCoinBalanceQuery } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import { profilePnlQuery, walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { useSocialViewer, type SocialViewer } from "#web/components/social/SignInGate.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CoinPosition } from "./CoinPosition.tsx";
import { holderLine } from "./holder-line.ts";
import styles from "./bonding-coin.module.css";

const noToken = async () => null;
/** The cost basis moves only with the trader's own trades, which invalidate it; a timer reads it again only while the wallet is not ready. */
const HOLDER_STALE_MS = 30 * 60_000;
const NOT_READY_POLL_MS = new Map([["syncing", 15_000], ["stale", 60_000]]);

/**
 * "Account position Entry at current supply $12K +$340 · +600%" for a holder of `coinType`, from the account's PnL since launch: every
 * venue's trades, judged coin by coin, so one coin's gap in history hides only that coin's line (the
 * profile's PnL reads the same entry). It reads only for a signed-in
 * trader whose active wallet holds this coin: once per page open, and once
 * again after each of their own committed trades, plus one every 15 s while the wallet's history is still syncing and every 60 s while it is delayed.
 * No other polling and no read on focus. Without a PnL,
 * or until this account's balance is known (and after a sell of all of it), it shows nothing. While the PnL is in flight
 * the line keeps its space unseen, so nothing moves when it lands.
 */
export function HolderLine({ coinType, capUsd }: Readonly<{ coinType: string | null; capUsd: string | null }>) {
  const supply = useContext(ChartMarketCapSupply);
  const { amountsHidden } = useShellPrefs();
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const phone = usePhoneLayout();
  const client = useAppQueryClient();
  const held = useHeldCoin(coinType);
  const canRead = !!coinType && supply != null && canReadHolderPnl(viewer, amountsHidden);
  const phoneHoldsCoin = usePhoneHolderBalance(coinType ?? "", phone && canRead);
  const holdsCoin = phone ? phoneHoldsCoin : held === "holds";
  const { data, isFetching, isError } = useQuery({
    ...profilePnlQuery(getAccessToken, "", true),
    enabled: canRead && holdsCoin,
    staleTime: HOLDER_STALE_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A wallet still syncing or delayed has no cost basis to trust yet: read again until it is ready, at the portfolio's pace.
    refetchInterval: (query) => {
      const every = NOT_READY_POLL_MS.get(query.state.data?.wallet_sync?.status ?? "ready");
      return every === undefined ? false : pollInterval(every, query);
    },
    retry: false,
  }, client);
  if (!canRead || !holdsCoin) return null;
  const line = !isError && data?.wallet_sync.status === "ready" ? holderLine(positionOf(data.assets, coinType), supply.atoms, capUsd) : null;
  if (!line) return isFetching ? <span className={styles.holderLine} data-holder-line="" aria-hidden /> : null;
  return <CoinPosition line={line} label="Account position"><span className={styles.holderLine} data-holder-line="">
    <span className={styles.positionLabel}>Account position </span>
    <span>Entry at current supply {line.entry} </span>
    <span className={styles.priceChange} data-direction={line.tone === "flat" ? undefined : line.tone}><span className="sr-only">Profit or loss </span>{line.pnl} · {line.percent}</span>
  </span></CoinPosition>;
}

function canReadHolderPnl(viewer: SocialViewer, amountsHidden: boolean) {
  return viewer.signedIn && !viewer.sessionPending && viewer.getAccessToken !== undefined && !amountsHidden;
}

/** Keep the phone's exact balance live after its trade sheet closes. A swap form shares this query while open. */
function usePhoneHolderBalance(coinType: string, enabled: boolean) {
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const client = useAppQueryClient();
  const checkBalance = enabled && isValidStructTag(coinType);
  const identity = useQuery({
    ...walletIdentityQuery(walletIdentityScope(viewer), getAccessToken),
    enabled: checkBalance,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, client);
  const address = identity.isSuccess ? identity.data.address : null;
  const balance = useQuery({
    ...walletCoinBalanceQuery(address ?? "", coinType, getAccessToken),
    enabled: checkBalance && !!address,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, client);
  return checkBalance && balance.isSuccess && !balance.isFetching && balance.data.atoms > BigInt(0);
}

function positionOf<Coin extends Readonly<{ coin_type: string }>>(coins: readonly Coin[], coinType: string): Coin | undefined {
  const type = normalizeStructTag(coinType);
  return coins.find((coin) => normalizeStructTag(coin.coin_type) === type);
}
