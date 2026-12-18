"use client";

import { useContext, useEffect } from "react";
import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useHeldCoin } from "#web/components/launchpad/trade/held-balance.tsx";
import { walletCoinBalanceQuery } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import { walletPnlQuery, walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { useSocialViewer, type SocialViewer } from "#web/components/social/SignInGate.tsx";
import { pollInterval, spreadMs } from "#web/lib/query/polling.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CoinPosition } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { holderLine, type HolderLine as PositionLine } from "#web/components/blast-ui/blocks/coin/holder-line.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

const ZERO_ATOMS = 0n;
const noToken = async () => null;
/** The cost basis moves only with the trader's own trades, which invalidate it; syncing and mismatched reads may need to catch up. */
const HOLDER_STALE_MS = 30 * 60_000;
const NOT_READY_POLL_MS = new Map([["syncing", 15_000], ["stale", 60_000]]);

/** Show only the active wallet's open position. The balance and PnL reads
 * can resolve in either order after a trade. Require agreement in atoms before
 * displaying any basis or gain. A transfer with unknown costs stays unknown. */
export function HolderLine({ coinType, capUsd, units }: Readonly<{ coinType: string | null; capUsd: string | null; units?: PositionUnits | null }>) {
  const supply = useContext(ChartMarketCapSupply);
  const { canRead, holding, asset, isFetching } = useHolderPosition(coinType, supply != null);
  if (!canRead || !holding || !supply) return null;
  const balance = formatHolding(holding.atoms, units);
  // A verified wallet quantity remains useful while indexing catches up. Never infer its cost.
  const current = asset ?? (balance ? { tracked_balance: holding.atoms.toString(), basis_usd: null } : null);
  const line = holderLine(current, supply.atoms, capUsd);
  if (!line) return isFetching ? <span className={styles.holderLine} data-holder-line="" aria-hidden /> : null;
  return <PositionSummary line={line} balance={balance} />;
}

/**
 * The active wallet's holding of `coinType` and its PnL record once both agree in atoms: the one source the
 * position card and the chart's entry line share. The reads are cached queries, so a second caller adds none.
 */
export function useHolderPosition(coinType: string | null, enabled = true) {
  const { amountsHidden } = useShellPrefs();
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const phone = usePhoneLayout();
  const held = useHeldCoin(coinType);
  const canRead = enabled && !!coinType && canReadHolderPnl(viewer, amountsHidden);
  const phoneHolding = usePhoneHolderBalance(coinType ?? "", phone && canRead);
  const holding = phone ? phoneHolding : held;
  const { asset, isFetching } = useWalletPosition(coinType ?? "", canRead ? holding : null, getAccessToken);
  return { canRead, holding, asset: canRead && holding ? asset : null, isFetching };
}

function PositionSummary({ line, balance }: Readonly<{ line: PositionLine; balance: string | null }>) {
  if (line.basis === null) return <CoinPosition line={line} balance={balance} label="Your position">
    <span className={styles.holderLine} data-holder-line="">You hold {line.value} · Cost unavailable</span>
  </CoinPosition>;
  return <CoinPosition line={line} balance={balance} label="Your position"><span className={styles.holderLine} data-holder-line="">
    <span className={styles.positionLabel}>Your position </span>
    <span>Entry at current supply {line.entry} </span>
    <span className={styles.priceChange} data-direction={line.tone === "flat" ? undefined : line.tone}><span className="sr-only">Profit or loss </span>{line.pnl} · {line.percent}</span>
  </span></CoinPosition>;
}

type PositionUnits = Readonly<{ symbol: string; memeDecimals: number }>;

function formatHolding(atoms: bigint, units?: PositionUnits | null) {
  if (!units) return null;
  const amount = compactFigure(atoms.toString(), units.memeDecimals);
  return amount ? `${amount} ${units.symbol}` : null;
}

// The rail and the closed phone sheet have different balance sources. Both
// must agree with the same wallet-scoped read before it can price an entry.
function useWalletPosition(coinType: string, holding: ReturnType<typeof useHeldCoin>, getAccessToken: NonNullable<SocialViewer["getAccessToken"]>) {
  const client = useAppQueryClient();
  const address = holding?.address ?? "";
  const atoms = holding?.atoms;
  const { data, isFetching, isError, refetch } = useQuery({
    ...walletPnlQuery(getAccessToken, address),
    enabled: !!holding,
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
  const ready = atoms !== undefined && !isError && data?.wallet === address && data.wallet_sync.status === "ready";
  const asset = ready ? positionOf(data.assets, coinType) : null;
  const mismatch = ready && asset?.tracked_balance !== atoms.toString();
  // A post-trade invalidation can beat the indexer. Retry once per balance
  // change. An unindexed transfer must never turn into an endless poll.
  useEffect(() => {
    if (!mismatch) return;
    const timer = setTimeout(() => { void refetch({ cancelRefetch: false }); }, spreadMs(5_000, Date.now()));
    return () => clearTimeout(timer);
  }, [mismatch, address, atoms, coinType, refetch]);
  return { asset: mismatch ? null : asset, isFetching };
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
  const address = identity.isSuccess && !identity.isFetching ? identity.data.address : null;
  const balance = useQuery({
    ...walletCoinBalanceQuery(address ?? "", coinType, getAccessToken),
    enabled: checkBalance && !!address,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, client);
  return checkBalance && address && balance.isSuccess && !balance.isFetching && balance.data.atoms > ZERO_ATOMS
    ? { address, atoms: balance.data.atoms } : null;
}

function positionOf<Coin extends Readonly<{ coin_type: string }>>(coins: readonly Coin[], coinType: string): Coin | undefined {
  const type = normalizeStructTag(coinType);
  return coins.find((coin) => normalizeStructTag(coin.coin_type) === type);
}
