"use client";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, lazy, Suspense, useContext, useEffect, useId, useRef, useState } from "react";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CollectIcon, CreatorIcon } from "#web/components/blast-ui/Icons.tsx";
import { Button, DisclosureButton } from "#web/components/blast-ui/Button.tsx";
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

import type { PoolFeeSetup } from "./CoinPoolFeeSplit.tsx";
import styles from "./bonding-coin.module.css";

export const CreatorChain = createContext<PoolFeeSetup | null>(null);
const EditCoin = lazy(() => import("./EditCoin.tsx").then(({ EditCoin }) => ({ default: EditCoin })));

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
    return <div><ClaimButton quiet claims={claims} target={target} leadingIcon={pool ? undefined : <CollectIcon />} label={label}
      disabled={meme.outstanding === ZERO && quote.outstanding === ZERO} keepVisible /></div>;
  }
  return <div className={styles.creatorFeeActions}>
    {action(curve, false, pool ? "Claim curve fees" : "Claim fees")}
    {pool && action(pool, true, "Claim pool fees")}
  </div>;
}

type FeeTotals = Readonly<{ units: FeeUnits; creator: VaultParty; pool?: VaultParty }>;

function FeeToken({ units, creator, pool, token, expanded }: FeeTotals & Readonly<{ token: "quote" | "meme"; expanded: boolean }>) {
  const { amountsHidden } = useShellPrefs();
  const quote = token === "quote";
  const decimals = quote ? units.quoteDecimals : units.memeDecimals;
  const symbol = quote ? units.quoteSymbol : units.symbol;
  const coinType = quote ? units.quoteType : units.coinType;
  const iconUrl = quote ? null : units.iconUrl ?? null;
  const amount = (atoms: bigint) => amountsHidden ? HIDDEN_AMOUNT : decimals === null ? NO_VALUE : formatAmountShort(atoms, decimals);
  // Only like-denominated amounts are added. Each claim still uses its own source.
  const unclaimed = creator[token].outstanding + (pool?.[token].outstanding ?? ZERO);
  function history(share: VaultParty, source: string) {
    const { accrued, claimed, outstanding } = share[token];
    return <p key={source}>
      {pool && <strong>{source} {amount(outstanding)} · </strong>}
      Earned {amount(accrued)} · Claimed {amount(claimed)}
    </p>;
  }
  return <li>
    <div className={styles.feeToken}>
      <span className={styles.feeMark} data-initial={Array.from(symbol)[0]} aria-hidden="true">
        <CoinMark coin={{ key: coinType || symbol, coinType: coinType ?? undefined, symbol, iconUrl }} size={22} />
      </span>
      <span>{symbol}</span>
      <strong data-zero={unclaimed === ZERO && !amountsHidden}>{amount(unclaimed)}</strong>
    </div>
    {expanded && <div className={styles.feeHistory}>
      {history(creator, "Curve")}
      {pool && history(pool, "Pool")}
    </div>}
  </li>;
}

function FeeSummary(props: FeeTotals) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return <>
    <div className={styles.feeHeading}>
      <p id={id + "-label"}>Unclaimed fees</p>
      <DisclosureButton variant="ghost" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>Details</DisclosureButton>
    </div>
    <div id={id} className={styles.feeSummary}>
      <ul aria-labelledby={id + "-label"}>
        <FeeToken {...props} token="quote" expanded={expanded} />
        <FeeToken {...props} token="meme" expanded={expanded} />
      </ul>
    </div>
  </>;
}

function CreatorHeading({ launch, units, metadataCapId, visible }: FeePanel & { visible: boolean }) {
  const setup = useContext(CreatorChain);
  const viewer = useSocialViewer();
  const active = viewer.signedIn && !viewer.sessionPending;
  return <div className={styles.creatorTitle}>
    <h2><span><CreatorIcon /></span>Creator</h2>
    {active && setup && metadataCapId && units.coinType && <Suspense fallback={null}>
      <EditCoin key={walletIdentityScope(viewer) + metadataCapId} setup={setup} visible={visible} symbol={units.symbol}
        target={{ launchId: launch.launchId, capId: metadataCapId, coinType: units.coinType }} />
    </Suspense>}
  </div>;
}

type FeePanel = Fees & Readonly<{ metadataCapId?: string | null; recipientPending: boolean; capId: string | null }>;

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
    <CreatorHeading {...props} visible={visible} />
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
    <FeeSummary units={units} creator={data.creator} pool={data.pool} />
    {rights}
    {signedIn && !recipientPending && capId && (claimPathSupports(path, "claim_launch_fees") || (data.pool && claimPathSupports(path, "claim_launch_lp_fees"))) &&
      <OwnedFees key={key} visible={visible} capId={capId} launch={launch} curve={data.creator} pool={data.pool} refresh={() => void refetch()} />}
  </>;
}
