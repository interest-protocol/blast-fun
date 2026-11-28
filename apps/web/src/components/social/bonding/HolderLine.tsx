"use client";

import { useContext } from "react";
import { normalizeStructTag } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useHeldCoin } from "#web/components/launchpad/trade/held-balance.tsx";
import { profilePnlQuery } from "#web/components/social/queries.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { holderLine } from "./holder-line.ts";
import styles from "./bonding-coin.module.css";

const noToken = async () => null;
/** The cost basis moves only with the trader's own trades, which invalidate it; a timer reads it again only while the wallet is not ready. */
const HOLDER_STALE_MS = 30 * 60_000;
const NOT_READY_POLL_MS = new Map([["syncing", 15_000], ["stale", 60_000]]);

/**
 * "In at $12K · +$340 · +600%" for a holder of `coinType`, from the account's PnL since launch: every
 * venue's trades, judged coin by coin, so one coin's gap in history hides only that coin's line (the
 * profile's PnL reads the same entry). It reads only for a signed-in
 * trader whose wallet a trade rail on screen has seen holding this coin: once per page open, and once
 * again after each of their own committed trades, plus one every 15 s while the wallet's history is still syncing and every 60 s while it is delayed.
 * No other polling and no read on focus. Without a PnL,
 * or until a rail has read this account holding the coin (and after a sell of all of it), it shows nothing. While the read is in flight
 * the line keeps its space unseen, so nothing moves when it lands.
 */
export function HolderLine({ coinType, capUsd }: Readonly<{ coinType: string | null; capUsd: string | null }>) {
  const supply = useContext(ChartMarketCapSupply);
  const { amountsHidden } = useShellPrefs();
  const { signedIn, getAccessToken } = useSocialViewer();
  const held = useHeldCoin(coinType);
  const { data, isFetching } = useQuery({
    ...profilePnlQuery(getAccessToken ?? noToken, "", true),
    enabled: signedIn && getAccessToken !== undefined && held === "holds" && !amountsHidden,
    staleTime: HOLDER_STALE_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A wallet still syncing or delayed has no cost basis to trust yet: read again until it is ready, at the portfolio's pace.
    refetchInterval: (query) => {
      const every = NOT_READY_POLL_MS.get(query.state.data?.wallet_sync?.status ?? "ready");
      return every === undefined ? false : pollInterval(every, query);
    },
    retry: false,
  }, useAppQueryClient());
  if (!coinType || !supply || amountsHidden || !signedIn || held !== "holds") return null;
  const line = data?.wallet_sync.status === "ready" ? holderLine(positionOf(data.assets, coinType), supply.atoms, capUsd) : null;
  if (!line) return isFetching ? <span className={styles.holderLine} data-holder-line="" aria-hidden /> : null;
  return <span className={styles.holderLine} data-holder-line="">
    <span>In at {line.entry}</span>
    <span className={styles.priceChange} data-direction={line.tone === "flat" ? undefined : line.tone}>{line.pnl} · {line.percent}</span>
  </span>;
}

function positionOf<Coin extends Readonly<{ coin_type: string }>>(coins: readonly Coin[], coinType: string): Coin | undefined {
  const type = normalizeStructTag(coinType);
  return coins.find((coin) => normalizeStructTag(coin.coin_type) === type);
}
