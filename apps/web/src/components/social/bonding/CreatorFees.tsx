"use client";

import { lateLazy, nothing, partFailed } from "#web/components/blast-ui/late-code.tsx";
import clsx from "clsx";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import type { CreatorLinks } from "@blast/core/web/contracts/creator-claims.ts";

import { formatAmountShort } from "#web/components/blast-ui/blocks/coin/fee-amount.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { FeeDestinations } from "#web/components/blast-ui/blocks/coin/FeeDestinations.tsx";
import { FeeSummary } from "#web/components/blast-ui/blocks/coin/FeeSummary.tsx";
import { CollectIcon, GlobeIcon, PencilIcon } from "#web/components/blast-ui/Icons.tsx";
import { CoinLinksForm } from "#web/components/blast-ui/blocks/coin/CoinLinksForm.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup, KitWindowTrigger } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import type { FeeUnits } from "#web/components/blast-ui/blocks/coin/fee-amount.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { ClaimButton, useToastedClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { claimPathSupports, creatorCapsClaimTarget, launchClaimTarget } from "#web/components/social/claim/claims.ts";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useCreatorRewards, TRADE_REFRESH_MS, FEE_FALLBACK_MS } from "./creator-rewards.ts";
import type { VaultParty } from "#web/modules/launchpad-contract/browser-rewards.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";

import type { PoolFeeSetup } from "./CoinPoolFeeSplit.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

import { LINK_FIELDS, LINK_REFUSALS, creatorCapsEligibilityQuery, curveFeeCapOwnerQuery, linkErrors, linkInputValue, linkValuesOf, saveCreatorLinks, useCreatorLinks, useOwnFeesHidden, type CreatorLinksGate, type LinkKey } from "./creator-links.ts";

const EditCoin = lateLazy(() => import("./EditCoin.tsx").then(module => module.EditCoin), nothing);
const CoinBanner = lateLazy(() => import("./CoinBanner.tsx").then(module => module.CoinBanner), partFailed("The banner"));

type Launch = Readonly<{ launchId: string; name: string }>;
type Fees = Readonly<{ launch: Launch; expected: ExpectedDeployment | null; units: FeeUnits }>;

const noToken = async () => null;
const ZERO = BigInt(0);

function ClaimRights({ launch }: Readonly<{ launch: Launch }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const router = useRouter();
  const runShellAction = useShellActions();
  const path = useShellClaimPath();
  const eligibility = useQuery({ ...creatorCapsEligibilityQuery(viewer, launch.launchId), refetchOnMount: "always" }, client);
  const claims = useToastedClaims(path, { onSettled: () => router.refresh() });

  if (!eligibility.isSuccess) return null;
  if (eligibility.data === null) {
    return <>
      <p>Set up your Blast wallet to claim creator caps.</p>
      <KitButton variant="primary" onClick={() => runShellAction("openFund")}>Set up wallet</KitButton>
      <KitButton variant="text" loading={eligibility.isFetching} loadingLabel="Checking wallet" onClick={() => void eligibility.refetch()}>Check again</KitButton>
    </>;
  }
  if (eligibility.isFetching || normalizeSuiAddress(eligibility.data.launch_id) !== launch.launchId) return null;
  return <ClaimButton quiet claims={claims} target={creatorCapsClaimTarget(launch, eligibility.data.claimant)} label="Claim creator caps" />;
}

type Withdrawal = Readonly<{ launch: Launch; units: FeeUnits; visible: boolean; curve: VaultParty; pool?: VaultParty; refresh: () => void }>;

function OwnedFees({ capId, ...fees }: Withdrawal & Readonly<{ capId: string }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const wallet = useQuery(walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? noToken), client);
  const address = wallet.isSuccess && wallet.data.address ? normalizeSuiAddress(wallet.data.address) : null;
  const owner = useQuery({
    ...curveFeeCapOwnerQuery(capId),
    enabled: !!address && fees.visible,
    staleTime: TRADE_REFRESH_MS,
    refetchInterval: (query) => fees.visible && (query.state.status === "error" || query.state.data === address) ? pollInterval(FEE_FALLBACK_MS, query) : false,
  }, client);

  if (!address || !owner.isSuccess || owner.data !== address) return null;
  return <WithdrawFees {...fees} />;
}

function hasBalance({ meme, quote }: VaultParty) {
  return meme.outstanding > ZERO || quote.outstanding > ZERO;
}

/** Both ledgers as one, as the one Claim takes them. Kept outside components: the React Compiler can't read bigint sums. */
function together(curve: VaultParty, pool?: VaultParty): VaultParty {
  if (!pool) return curve;
  const add = (a: VaultParty["meme"], b: VaultParty["meme"]) => ({ ...a, accrued: a.accrued + b.accrued, claimed: a.claimed + b.claimed, outstanding: a.outstanding + b.outstanding });
  return { meme: add(curve.meme, pool.meme), quote: add(curve.quote, pool.quote) };
}

/**
 * One Claim for the creator's fees: before migration the curve's, after it both the curve's and
 * the pool's in one transaction (the server takes each ledger that holds fees), as on Claims.
 */
/** "Claim 1 SUI + 3 TEST": what the press takes, or "Claim fees" when the amounts are hidden or a unit is unknown. */
function claimLabel({ meme, quote }: VaultParty, units: FeeUnits, amountsHidden: boolean): string {
  const knownUnits = (!quote.outstanding || units.quoteDecimals !== null) && (!meme.outstanding || units.memeDecimals !== null);
  if (amountsHidden || !knownUnits) return "Claim fees";
  const amounts: string[] = [];
  if (quote.outstanding && units.quoteDecimals !== null) amounts.push(`${formatAmountShort(quote.outstanding, units.quoteDecimals)} ${units.quoteSymbol}`);
  if (meme.outstanding && units.memeDecimals !== null) amounts.push(`${formatAmountShort(meme.outstanding, units.memeDecimals)} ${units.symbol}`);
  return `Claim ${amounts.join(" + ") || "fees"}`;
}

function WithdrawFees({ launch, units, curve, pool, refresh }: Withdrawal) {
  const { amountsHidden } = useShellPrefs();
  const path = useShellClaimPath();
  const claims = useToastedClaims(path, { onSettled: refresh });
  // The vault is only named when it holds fees: a curve-only claim needs no vault.
  const both = pool !== undefined && hasBalance(pool);
  const party = both ? together(curve, pool) : curve;
  const target = launchClaimTarget(launch, { kind: both ? "claim_launch_all_fees" : "claim_launch_fees", claimed: `${party.meme.claimed}:${party.quote.claimed}` });
  if (!claimPathSupports(path, target.kind)) return null;
  return <div className={styles.creatorFeeActions}>
    <div><ClaimButton quiet claims={claims} target={target} leadingIcon={<CollectIcon />} label={claimLabel(party, units, amountsHidden)}
      disabled={!hasBalance(party)} keepVisible /></div>
  </div>;
}

/**
 * What a creator edits without a wallet, shown only to whoever may. Once the caps are claimed the banner
 * stands in Edit, with the logo; before that there is no Edit, so it stands here with the links.
 */
function LinksEditor(gate: CreatorLinksGate) {
  const links = useCreatorLinks(gate);
  const [open, setOpen] = useState(false);
  if (!links) return null;
  const banner = gate.recipientPending && links.cover !== undefined;
  return <KitWindow open={open} onOpenChange={setOpen}>
    <KitWindowTrigger aria-label={banner ? "Edit banner and links" : "Edit coin links"} render={<KitButton variant="text" size="lg" />}>
      {banner ? <><PencilIcon />Edit</> : <><GlobeIcon />Links</>}
    </KitWindowTrigger>
    <KitWindowPopup title={banner ? "Edit banner and links" : "Edit links"}>
      {open ? <Suspense fallback={<SkeletonLine label="Loading the banner" />}>
        {banner ? <CoinBanner gate={gate} /> : null}
        <LinksForm key={JSON.stringify(linkValuesOf(links))} launchId={gate.launchId} links={links} close={() => setOpen(false)} />
      </Suspense> : null}
    </KitWindowPopup>
  </KitWindow>;
}

function LinksForm({ launchId, links, close }: Readonly<{ launchId: string; links: CreatorLinks; close: () => void }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState(() => linkValuesOf(links));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const errors = linkErrors(values);
  const stored = linkValuesOf(links);
  const changed = LINK_FIELDS.some((field) => values[field.key as LinkKey] !== stored[field.key as LinkKey]);

  async function save() {
    setSaving(true);
    setMessage("");
    const saved = await saveCreatorLinks({ getAccessToken: viewer.getAccessToken ?? noToken }, launchId, values).finally(() => setSaving(false));
    if (saved.status !== "ok") {
      setMessage((saved.status === "refused" && LINK_REFUSALS[saved.code]) || "Couldn't save the links. Try again.");
      return;
    }
    const key = queryKeys.me.creatorLinks(walletIdentityScope(viewer), launchId);
    // A reread still on its way knows the links from before this save.
    await client.cancelQueries({ queryKey: key });
    client.setQueryData(key, (now: CreatorLinks | null | undefined) =>
      // A banner changed while the links were saved is newer than the one this answer carries.
      now ? { ...saved.body, cover: now.cover } : saved.body);
    toast("Links saved", { sub: "They appear on the coin page within a minute." });
    close();
    router.refresh();
  }

  return <CoinLinksForm fields={LINK_FIELDS} values={values} errors={errors} saving={saving} message={message}
    changed={changed}
    onChange={(key, value) => {
      setValues((current) => ({ ...current, [key]: linkInputValue(key as LinkKey, value) }));
      setMessage("");
    }}
    onSave={() => void save()} />;
}

function CreatorHeading({ launch, units, metadataCapId, visible, setup, recipientPending, capId }: FeePanel & { visible: boolean }) {
  const viewer = useSocialViewer();
  const active = viewer.signedIn && !viewer.sessionPending;
  const gate = { launchId: launch.launchId, visible, recipientPending, capId };
  return <div className={styles.creatorTitle}>
    <h2><span><CollectIcon /></span>Creator fees</h2>
    {active && <span className={styles.creatorActions}>
      {setup && metadataCapId && units.coinType && <Suspense fallback={null}>
        <EditCoin key={walletIdentityScope(viewer) + metadataCapId} setup={setup} visible={visible} symbol={units.symbol} bannerGate={{ ...gate, verified: true }}
          target={{ launchId: launch.launchId, capId: metadataCapId, coinType: units.coinType }} />
      </Suspense>}
      <LinksEditor key={walletIdentityScope(viewer)} {...gate} />
    </span>}
  </div>;
}

type FeePanel = Fees & Readonly<{ setup?: PoolFeeSetup | null; metadataCapId?: string | null; recipientPending: boolean; capId?: string | null }>;

export function CreatorFees(props: FeePanel) {
  const panel = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(() => typeof window !== "undefined" && typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!panel.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), { rootMargin: "160px" });
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);
  return <section ref={panel} className={clsx(styles.creatorFees, fade.solid)} data-coin-surface="" aria-label="Creator fees">
    <CreatorHeading {...props} visible={visible} />
    <FeeBalances {...props} visible={visible} />
  </section>;
}

function FeeBalances({ launch, expected, units, recipientPending, capId, visible }: FeePanel & { visible: boolean }) {
  const viewer = useSocialViewer();
  const path = useShellClaimPath();
  const hidden = useOwnFeesHidden({ launchId: launch.launchId, visible, recipientPending, capId });
  const { data, isError, isFetching, refetch } = useCreatorRewards(launch.launchId, expected, visible, true);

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
    {data && <FeeSummary units={units} creator={data.creator} pool={data.pool} hidden={hidden} />}
    <div className={styles.feeDelay}>
      <span role="status">{data ? "Last update · Retrying automatically" : "Fees delayed · Retrying automatically"}</span>
      <KitButton size="xs" variant="text" loading={isFetching} loadingLabel="Checking fees" onClick={() => void refetch()}>Refresh</KitButton>
    </div>
    {rights}
  </>;
  if (!data) return <><SkeletonLine label="Checking fees" />{rights}</>;
  return <>
    <FeeSummary units={units} creator={data.creator} pool={data.pool} hidden={hidden} />
    {rights}
    {signedIn && !recipientPending && capId && claimPathSupports(path, data.pool && hasBalance(data.pool) ? "claim_launch_all_fees" : "claim_launch_fees") &&
      <OwnedFees key={key} visible={visible} capId={capId} launch={launch} units={units} curve={data.creator} pool={data.pool} refresh={() => void refetch()} />}
  </>;
}

/** The Fees tab: it shares the card's public query and only mounts when selected. */
export function CoinFeeTotals({ launchId, expected, units, graduated, recipientPending, capId }: Omit<CreatorLinksGate, "visible"> & Readonly<{
  expected: ExpectedDeployment | null; units: FeeUnits; graduated: boolean;
}>) {
  const read = useCreatorRewards(launchId, expected, true, false);
  const hidden = useOwnFeesHidden({ launchId, visible: true, recipientPending, capId });
  const fees = read.data?.rewards;
  const failed = read.isError || (fees && (fees.coin !== units.coinType || fees.quote !== units.quoteType));
  return <FeeDestinations rewards={fees} units={units} graduated={graduated} hidden={hidden} fetching={read.isFetching}
    retry={failed ? () => void read.refetch() : undefined} />;
}
