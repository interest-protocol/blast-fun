"use client";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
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
import { readLaunchRewards, type VaultParty } from "#web/modules/launchpad-contract/browser-rewards.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";

import styles from "./bonding-coin.module.css";

type Launch = Readonly<{ launchId: string; name: string }>;
type Fees = Readonly<{ launch: Launch; expected: ExpectedDeployment | null; units: FeeUnits }>;

const noToken = async () => null;
const ZERO = BigInt(0);
const TRADE_REFRESH_MS = 5_000;
const FEE_FALLBACK_MS = 30_000;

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
    return <>
      <p>Set up your Blast wallet to claim these fees.</p>
      <Button variant="primary" onClick={() => runShellAction("openFund")}>Set up wallet</Button>
      <Button variant="ghost" loading={eligibility.isFetching} loadingLabel="Checking wallet" onClick={() => void eligibility.refetch()}>Check again</Button>
    </>;
  }
  if (eligibility.isFetching || normalizeSuiAddress(eligibility.data.launch_id) !== launch.launchId) return null;
  return <ClaimButton quiet claims={claims} target={creatorCapsClaimTarget(launch)} label="Claim rights" />;
}

type Withdrawal = Readonly<{ launch: Launch; visible: boolean; curve: VaultParty; pool?: VaultParty; refresh: () => void }>;

function OwnedFees({ capId, ...fees }: Withdrawal & Readonly<{ capId: string }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const wallet = useQuery(walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? noToken), client);
  const address = wallet.isSuccess && wallet.data.address ? normalizeSuiAddress(wallet.data.address) : null;
  const owner = useQuery({
    queryKey: [...queryKeys.public, "curve-fee-cap-owner", capId],
    queryFn: async ({ signal }) => {
      const response = await gatedFetch(`/api/launchpad/creator-caps/${capId}`, { signal });
      if (!response.ok) throw new Error("Creator cap unavailable");
      const { owner }: { owner?: unknown } = await response.json();
      return typeof owner === "string" && SUI_OBJECT_ID_PATTERN.test(owner) ? owner : null;
    },
    enabled: !!address && fees.visible,
    staleTime: TRADE_REFRESH_MS,
    refetchInterval: (query) => fees.visible && (query.state.status === "error" || query.state.data === address) ? pollInterval(FEE_FALLBACK_MS, query) : false,
  }, client);

  if (!address || !owner.isSuccess || owner.data !== address) return null;
  return <WithdrawFees {...fees} />;
}

function WithdrawFees({ launch, curve, pool, refresh }: Withdrawal) {
  const path = useShellClaimPath();
  const claims = useToastedClaims(path, { onSettled: refresh });
  function action({ meme, quote }: VaultParty, vault: boolean, label: string) {
    const target = launchClaimTarget(launch, { vault, claimed: `${meme.claimed}:${quote.claimed}` });
    if (!claimPathSupports(path, target.kind)) return null;
    return <div><ClaimButton quiet claims={claims} target={target} label={label}
      disabled={meme.outstanding === ZERO && quote.outstanding === ZERO} keepVisible /></div>;
  }
  return <div className={styles.feeActions}>
    {action(curve, false, pool ? "Claim curve fees" : "Claim fees")}
    {pool && action(pool, true, "Claim pool fees")}
  </div>;
}

function Ledger({ share, units, label }: Readonly<{ share: VaultParty; units: FeeUnits; label: string }>) {
  const { amountsHidden } = useShellPrefs();
  const amount = (atoms: bigint, decimals: number | null) =>
    amountsHidden ? HIDDEN_AMOUNT : decimals === null ? NO_VALUE : formatAmountShort(atoms, decimals);
  return (
    <table className={styles.creatorFeeAmounts}>
      <caption className="sr-only">{label} creator fees</caption>
      <thead><tr><th scope="col">{label}</th><th scope="col">Earned</th><th scope="col">Claimed</th><th scope="col">Unclaimed</th></tr></thead>
      <tbody>
        {(["quote", "meme"] as const).map((token) => {
          const decimals = token === "quote" ? units.quoteDecimals : units.memeDecimals;
          return <tr key={token}>
            <th scope="row">{token === "quote" ? units.quoteSymbol : units.symbol}</th>
            {(["accrued", "claimed", "outstanding"] as const).map((field) =>
              <td key={field}>{amount(share[token][field], decimals)}</td>)}
          </tr>;
        })}
      </tbody>
    </table>
  );
}

type FeePanel = Fees & Readonly<{ recipientPending: boolean; capId: string | null }>;

export function CreatorFees(props: FeePanel) {
  const panel = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(() => typeof window !== "undefined" && typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!panel.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), { rootMargin: "160px" });
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);
  return <section ref={panel} className={styles.creatorFees} aria-label="Creator fees">
    <h2>Creator fees</h2>
    <FeeBalances {...props} visible={visible} />
  </section>;
}

function FeeBalances({ launch, expected, units, recipientPending, capId, visible }: FeePanel & { visible: boolean }) {
  const viewer = useSocialViewer();
  const path = useShellClaimPath();
  const client = useAppQueryClient();
  const { data, isError, isFetching, refetch } = useQuery({
    enabled: visible,
    queryKey: [...queryKeys.public, "creator-fees", launch.launchId, expected?.network, expected?.deployment],
    queryFn: async () => {
      const result = await readLaunchRewards(launch.launchId, browserMarketDependencies(expected));
      if (result.status !== "fresh" || result.data.kind === "refused") throw new Error("Creator fees unavailable");
      const { creator, vault } = result.data.value;
      return { creator, pool: vault?.creator };
    },
    staleTime: TRADE_REFRESH_MS,
    refetchInterval: (query) => visible ? pollInterval(FEE_FALLBACK_MS, query) : false,
  }, client);

  useEffect(() => {
    if (!visible || !units.coinType) return;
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
  }, [refetch, units.coinType, visible]);

  const signedIn = viewer.signedIn && !viewer.sessionPending;
  const key = `${walletIdentityScope(viewer)}:${launch.launchId}`;
  const rights = signedIn && recipientPending && claimPathSupports(path, "claim_creator_caps")
    ? <ClaimRights key={key} launch={launch} /> : null;
  if (isError) return <>
    <div className={styles.feeDelay}>
      <span role="status">Fees delayed · Retrying automatically</span>
      <Button size="sm" variant="ghost" loading={isFetching} loadingLabel="Checking fees" onClick={() => void refetch()}>Refresh</Button>
    </div>
    {rights}
  </>;
  if (!data) return <><SkeletonLine label="Checking fees" />{rights}</>;
  return <>
    <div className={styles.feeLedgers}>
      <Ledger share={data.creator} units={units} label="Curve" />
      {data.pool && <Ledger share={data.pool} units={units} label="Pool" />}
    </div>
    {rights}
    {signedIn && !recipientPending && capId && (claimPathSupports(path, "claim_launch_fees") || (data.pool && claimPathSupports(path, "claim_launch_lp_fees"))) &&
      <OwnedFees key={key} visible={visible} capId={capId} launch={launch} curve={data.creator} pool={data.pool} refresh={() => void refetch()} />}
  </>;
}
