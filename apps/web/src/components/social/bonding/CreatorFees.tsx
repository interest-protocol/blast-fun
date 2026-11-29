"use client";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import type { FeeUnits } from "#web/components/launchpad/fees/FeesView.tsx";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { ClaimButton, useToastedClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { claimPathSupports, creatorCapsClaimTarget, launchClaimTarget } from "#web/components/social/claim/claims.ts";
import { fetchCreatorCapsEligibility } from "#web/components/social/claim/creator-caps-client.ts";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readLaunchRewards } from "#web/modules/launchpad-contract/browser-rewards.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import styles from "./bonding-coin.module.css";

type Launch = Readonly<{ launchId: string; name: string }>;
type Fees = Readonly<{ launch: Launch; expected: ExpectedDeployment | null; units: FeeUnits }>;

const noToken = async () => null;
const ZERO = BigInt(0);
const TRADE_REFRESH_MS = 5_000;
const FEE_FALLBACK_MS = 30_000;

function Panel({ children, action }: Readonly<{ children?: ReactNode; action: ReactNode }>) {
  return (
    <section className={styles.card} aria-label="Creator fees">
      <h2>Creator fees</h2>
      {children}
      {action}
    </section>
  );
}

function ClaimRights({ launch }: Readonly<{ launch: Launch }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const router = useRouter();
  const runShellAction = useShellActions();
  const path = useShellClaimPath();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const eligibility = useQuery({
    queryKey: queryKeys.me.creatorCaps(walletIdentityScope(viewer), launch.launchId),
    queryFn: async ({ signal }) => {
      const result = await fetchCreatorCapsEligibility({ getAccessToken, signal }, launch.launchId);
      if (result.status === "refused" && result.code === "blast_wallet_missing" && result.reasons?.includes("creator_recipient_verified")) return null;
      return unwrapApiResult(result);
    },
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, client);
  const claims = useToastedClaims(path, { onSettled: () => router.refresh() });

  if (!eligibility.isSuccess) return null;
  if (eligibility.data === null) {
    return <Panel action={<>
      <Button variant="primary" onClick={() => runShellAction("openFund")}>Set up wallet</Button>
      <Button variant="ghost" loading={eligibility.isFetching} loadingLabel="Checking wallet" onClick={() => void eligibility.refetch()}>Check again</Button>
    </>}><p>Set up your Blast wallet to claim these fees.</p></Panel>;
  }
  if (eligibility.isFetching || normalizeSuiAddress(eligibility.data.launch_id) !== launch.launchId) return null;
  return <Panel action={<ClaimButton claims={claims} target={creatorCapsClaimTarget(launch)} label="Claim rights" />} />;
}

function OwnedCurveFees({ capId, ...fees }: Fees & Readonly<{ capId: string }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const wallet = useQuery(walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? noToken), client);
  const address = wallet.isSuccess ? wallet.data.address : null;
  const owner = useQuery({
    queryKey: ["curve-fee-cap-owner", capId],
    queryFn: async ({ signal }) => {
      const response = await gatedFetch(`/api/launchpad/creator-caps/${capId}`, { signal });
      if (!response.ok) throw new Error("Creator cap unavailable");
      const { owner }: { owner?: unknown } = await response.json();
      return typeof owner === "string" && SUI_OBJECT_ID_PATTERN.test(owner) ? owner : null;
    },
    enabled: !!address,
    retry: false,
    staleTime: TRADE_REFRESH_MS,
  }, client);

  if (!address || !owner.isSuccess || owner.data !== normalizeSuiAddress(address)) return null;
  return <WithdrawFees {...fees} />;
}

function WithdrawFees({ launch, expected, units }: Fees) {
  const client = useAppQueryClient();
  const path = useShellClaimPath();
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ["creator-fees", launch.launchId, expected?.network, expected?.deployment],
    queryFn: async () => {
      const result = await readLaunchRewards(launch.launchId, browserMarketDependencies(expected));
      if (result.status !== "fresh" || result.data.kind === "refused") throw new Error("Creator fees unavailable");
      return result.data.value.creator;
    },
    staleTime: TRADE_REFRESH_MS,
    refetchInterval: (query) => pollInterval(FEE_FALLBACK_MS, query),
  }, client);

  useEffect(() => {
    if (!units.coinType) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = tabMarketStream()?.observe(units.coinType, {
      live: () => {},
      trade: () => {
        if (timer !== undefined || document.visibilityState !== "visible") return;
        timer = setTimeout(() => {
          timer = undefined;
          void refetch({ cancelRefetch: false });
        }, TRADE_REFRESH_MS);
      },
    });
    return () => {
      stop?.();
      clearTimeout(timer);
    };
  }, [refetch, units.coinType]);

  const claims = useToastedClaims(path, { onSettled: () => void refetch() });
  if (isError) return (
    <Panel action={<EmptyState title="Fees unavailable" role="alert" compact action={
      <Button size="sm" loading={isFetching} loadingLabel="Checking fees" onClick={() => void refetch()}>Try again</Button>
    } />} />
  );
  if (!data) return <Panel action={<SkeletonLine label="Checking fees" />} />;

  const { meme, quote } = data;
  const target = launchClaimTarget(launch, { vault: false, claimed: `${meme.claimed}:${quote.claimed}` });
  return (
    <Panel action={
      <ClaimButton
        claims={claims}
        target={target}
        label="Withdraw fees"
        disabled={meme.outstanding === ZERO && quote.outstanding === ZERO}
        keepVisible
      />
    }>
      <div className={styles.creatorFeeAmounts}>
        <CoinAmount amount={units.memeDecimals === null ? NO_VALUE : formatAmountShort(meme.outstanding, units.memeDecimals)}
          symbol={units.symbol} coinType={units.coinType} iconUrl={units.iconUrl} />
        <CoinAmount amount={units.quoteDecimals === null ? NO_VALUE : formatAmountShort(quote.outstanding, units.quoteDecimals)}
          symbol={units.quoteSymbol} coinType={units.quoteType} />
      </div>
    </Panel>
  );
}

export function CreatorFees({ recipientPending, capId, ...fees }: Fees & Readonly<{ recipientPending: boolean; capId: string | null }>) {
  const viewer = useSocialViewer();
  const path = useShellClaimPath();
  if (!viewer.signedIn || viewer.sessionPending) return null;
  const key = `${walletIdentityScope(viewer)}:${fees.launch.launchId}`;
  if (recipientPending) {
    return claimPathSupports(path, "claim_creator_caps") ? <ClaimRights key={key} launch={fees.launch} /> : null;
  }
  return capId && claimPathSupports(path, "claim_launch_fees") ? <OwnedCurveFees key={key} capId={capId} {...fees} /> : null;
}
