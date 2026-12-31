"use client";

import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { ContinueSetup, SignInLink } from "#web/components/social/SignInGate.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PRESALE_COLUMNS } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { DataList } from "#web/components/blast-ui/DataList.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { SocialMePresales } from "@blast/core/web/contracts/profile-page.ts";
import { CreatorEarnings } from "#web/components/social/creator-earnings/CreatorEarnings.tsx";
import { claimableEarnings } from "#web/components/social/creator-earnings/claimable-earnings.ts";
import type { CreatorEarningsRead } from "#web/components/social/creator-earnings/use-creator-earnings.ts";
import { RewardsSection } from "#web/components/social/rewards/RewardsPage.tsx";
import { waitingTotal, type RewardCoinView, type RewardPayoutView } from "#web/components/social/rewards/rewards-model.ts";
import { positionView, vestingView } from "#web/components/social/profile/profile-model.ts";
import { useToastedClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { projectClaimPosition, walletClaims } from "#web/components/social/claim/claim-projection.ts";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { WalletLaunches } from "#web/components/launchpad/discovery/WalletLaunches.tsx";
import { LaunchRewards, type CreatorAccountRead, type CreatorWalletRead } from "#web/components/social/launch-rewards/LaunchRewards.tsx";
import { ReadyPositions, VestingsList } from "#web/components/social/portfolio/HoldingsLists.tsx";
import { claimCount } from "#web/components/blast-ui/blocks/profile/claim-count.ts";
import { ClaimsSection, ClaimsSummary, ClaimsTallyProvider, WaitingAmounts } from "#web/components/blast-ui/blocks/profile/ClaimsSection.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Claims.module.css";

export type ClaimsMode = "loading" | "visitor" | "no-account" | "ready";

export type ClaimsViewData = Readonly<{
  mode: ClaimsMode;
  holdingsErrorMessage?: string;
  retryHoldings?: () => void;
  holdings: SocialMePresales | null;
  holdingsFailed: boolean;
  hidden: boolean;
  rewards: ClaimRewards;
  creatorEarnings?: CreatorEarningsRead;
  launchWallets?: readonly string[];
  claimWallet?: string | null;
  creatorAccount?: CreatorAccountRead;
  creatorWallet?: CreatorWalletRead;
}>;

export type ClaimRewards = Readonly<{
  waitingComplete?: boolean;
  errorMessage?: string;
  status: "off" | "loading" | "ready" | "error";
  coins: readonly RewardCoinView[];
  latest: readonly RewardPayoutView[];
  retry: () => void;
}>;


export function ClaimsView({ data, nowMs }: Readonly<{ data: ClaimsViewData; nowMs: number }>) {
  const claims = useToastedClaims(useShellClaimPath(), { toastRefusals: true });
  return <ClaimsBody claims={walletClaims(claims, data.claimWallet)} data={data} nowMs={nowMs} />;
}

function launchWalletsOf(data: ClaimsViewData): readonly string[] | null {
  return data.launchWallets ?? (data.mode === "loading" ? null : []);
}

function LaunchesBody({ data }: Readonly<{ data: ClaimsViewData }>) {
  const wallets = launchWalletsOf(data);
  return <WalletLaunches addresses={wallets} />;
}

function HolderRewards({ data, nowMs }: Readonly<{ data: ClaimsViewData; nowMs: number }>) {
  return <ClaimsSection id="rewards" title="Holder rewards" count={data.rewards.status === "ready" ? data.rewards.coins.length : undefined}>
      {data.rewards.status === "ready" && !data.hidden ? <WaitingTotals coins={data.rewards.coins} complete={data.rewards.waitingComplete} /> : null}
      <RewardsSection data={{ ...data.rewards, mode: data.mode }} nowMs={nowMs} hidden={data.hidden} />
    </ClaimsSection>;
}

function CreatorIncome({ data, claims }: Readonly<{ data: ClaimsViewData; claims: ReturnType<typeof useToastedClaims> }>) {
  const earnings = data.creatorEarnings;
  if (!earnings) return null;
  return <ClaimsSection id="earnings" title="Creator earnings" ready={claimableEarnings(earnings)}>
    <CreatorEarnings read={earnings} claims={claims} hidden={data.hidden} />
  </ClaimsSection>;
}

/**
 * Claims for a trader who has no time: the top line says how many claims are ready and where,
 * then each section is one collapsed card whose header already says what is inside. Optional
 * creator caps come last so a late empty response never moves a section under the pointer.
 */
function ClaimsBody({ data, nowMs, claims }: Readonly<{ data: ClaimsViewData; nowMs: number; claims: ReturnType<typeof useToastedClaims> }>) {
  const wallets = launchWalletsOf(data);
  const organize = data.mode === "ready";
  if (data.mode === "visitor") {
    return <EmptyState icon={<WalletIcon />} action={<SignInLink />} title="Sign in to see your claims" />;
  }
  if (data.mode === "no-account") {
    return <EmptyState icon={<WalletIcon />} action={<ContinueSetup />} title="Finish setting up your account" />;
  }
  const launches = wallets === null || wallets.length > 0;
  const sections = <>
    <ClaimsVesting claims={claims} data={data} nowMs={nowMs} organize={organize} />
    <CreatorIncome data={data} claims={claims} />
    <HolderRewards data={data} nowMs={nowMs} />
    <ClaimsAllocations claims={claims} data={data} nowMs={nowMs} />
    {launches ? (
      <ClaimsSection id="launches" title="Your launches">
        <LaunchesBody data={data} />
      </ClaimsSection>
    ) : null}
  </>;
  return <ClaimsTallyProvider><div className={styles.claims}>
    <ClaimsSummary />
    {launches || data.creatorAccount ? <LaunchRewards addresses={wallets} active={data.mode === "ready"} hidden={data.hidden} claims={claims} claimWallet={data.claimWallet ?? null} creatorAccount={data.creatorAccount} creatorWallet={data.creatorWallet}>{sections}</LaunchRewards> : sections}
  </div></ClaimsTallyProvider>;
}

function WaitingTotals({ coins, complete }: Readonly<{ coins: readonly RewardCoinView[]; complete?: boolean }>) {
  if (complete === false) return null;
  const queued = waitingTotal(coins, "next");
  const manual = waitingTotal(coins, "unpayable");
  return <WaitingAmounts queued={queued} manual={manual} />;
}

function ClaimsVesting({ data, nowMs, claims, organize }: Readonly<{ data: ClaimsViewData; nowMs: number; claims: ReturnType<typeof useToastedClaims>; organize: boolean }>) {
  const phone = usePhoneLayout();
  const holdings = organize ? data.holdings : null;
  const positions = holdings?.positions.filter(position =>
    positionView(projectClaimPosition(position, claims), data.hidden, nowMs).claim !== null,
  ) ?? [];
  const ready = holdings?.vestings.filter(row => vestingView(row, data.hidden, nowMs, claims).right.kind === "claim") ?? [];
  const known = organize && holdings !== null && !data.holdingsFailed;
  const listClasses = { list: styles.pfList, row: styles.posRow };
  return <ClaimsSection id="presale" title="Presale claims" ready={known || data.holdingsFailed ? claimCount(positions.length + ready.length, known) : undefined}>
    {positions.length ? <ReadyPositions claims={claims} hidden={data.hidden} nowMs={nowMs} positions={positions} /> : null}
    {ready.length ? <VestingsList claims={claims} classes={listClasses} compact={phone} hidden={data.hidden} nowMs={nowMs} vestings={ready} /> : null}
    {known && positions.length === 0 && ready.length === 0 ? <EmptyState compact heading={3} icon={<WalletIcon />} title="No presale claims ready">{holdings?.vestings.length ? "Locked allocations unlock below." : null}</EmptyState> : null}
    {known ? null : <PendingHoldings failed={data.holdingsFailed} message={data.holdingsErrorMessage} retry={data.retryHoldings} />}
  </ClaimsSection>;
}

/** Presale allocations still locked: listed, nothing to claim yet. */
function ClaimsAllocations({ data, nowMs, claims }: Readonly<{ data: ClaimsViewData; nowMs: number; claims: ReturnType<typeof useToastedClaims> }>) {
  if (data.mode !== "ready" || !data.holdings) return null;
  const ready = new Set(data.holdings.vestings.filter(row => vestingView(row, data.hidden, nowMs, claims).right.kind === "claim").map(row => row.schedule_id));
  const locked = data.holdings.vestings.filter(row => !ready.has(row.schedule_id));
  if (!locked.length) return null;
  return <ClaimsSection id="allocations" title="Locked allocations" count={locked.length}>
    <VestingsList claims={claims} classes={{ list: styles.pfList, row: styles.posRow }} hidden={data.hidden} nowMs={nowMs} vestings={locked} />
  </ClaimsSection>;
}

function PendingHoldings({ failed, message, retry }: Readonly<{ failed: boolean; message?: string; retry?: () => void }>) {
  return failed ? (
    <ClaimsLoadError message={message} retry={retry} title="Your holdings could not load" />
  ) : <DataList action columns={PRESALE_COLUMNS.backed} inset itemKey={String} items={[]} label="Presales to claim" pending row={() => null} />;
}
