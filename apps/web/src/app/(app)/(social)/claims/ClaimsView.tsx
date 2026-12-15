"use client";

import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { ContinueSetup } from "#web/components/social/SignInGate.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { PortfolioVesting } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialMePresales } from "@blast/core/web/contracts/profile-page.ts";
import { CreatorEarnings } from "#web/components/social/creator-earnings/CreatorEarnings.tsx";
import type { CreatorEarningsRead } from "#web/components/social/creator-earnings/use-creator-earnings.ts";
import { RewardsSection } from "#web/components/social/rewards/RewardsPage.tsx";
import { waitingTotal, type RewardCoinView, type RewardPayoutView } from "#web/components/social/rewards/rewards-model.ts";
import { positionView, vestingView } from "#web/components/social/profile/profile-model.ts";
import { useToastedClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { projectClaimPosition, walletClaims } from "#web/components/social/claim/claim-projection.ts";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { WalletLaunches } from "#web/components/launchpad/discovery/WalletLaunches.tsx";
import { LaunchRewards, type CreatorAccountRead, type CreatorWalletRead } from "#web/components/social/launch-rewards/LaunchRewards.tsx";
import { ReceivedSchedules } from "#web/components/social/portfolio/ReceivedSchedules.tsx";
import { PositionsList, VestingsList } from "#web/components/social/portfolio/HoldingsLists.tsx";
import { ClaimsSection, WaitingAmounts } from "#web/components/blast-ui/blocks/profile/ClaimsSection.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Claims.module.css";

export type ClaimsMode = "loading" | "visitor" | "no-account" | "ready";

export type ClaimsViewData = Readonly<{
  mode: ClaimsMode;
  scheduleScope?: string;
  retrySchedules?: () => void;
  scheduleMessage?: string;
  holdingsErrorMessage?: string;
  retryHoldings?: () => void;
  vesting?: PortfolioVesting | null;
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
  return wallets === null ? <PendingPanel label="Loading your launches" /> : <WalletLaunches addresses={wallets} />;
}

function HolderRewards({ data, nowMs }: Readonly<{ data: ClaimsViewData; nowMs: number }>) {
  return <ClaimsSection fold={data.mode === "ready"} title="Holder rewards" count={data.rewards.status === "ready" ? data.rewards.coins.length : undefined} heading="pf-rewards">
      {data.rewards.status === "ready" && !data.hidden ? <WaitingTotals coins={data.rewards.coins} complete={data.rewards.waitingComplete} /> : null}
      <RewardsSection data={{ ...data.rewards, mode: data.mode }} nowMs={nowMs} hidden={data.hidden} />
    </ClaimsSection>;
}

function CreatorIncome({ data, claims }: Readonly<{ data: ClaimsViewData; claims: ReturnType<typeof useToastedClaims> }>) {
  const earnings = data.creatorEarnings;
  if (!earnings) return null;
  const count = earnings.status === "ready" && !earnings.more ? earnings.earnings.length + earnings.vestings.length : undefined;
  return <ClaimsSection fold={data.mode === "ready"} title="Creator earnings" count={count}>
    <CreatorEarnings read={earnings} claims={claims} hidden={data.hidden} />
  </ClaimsSection>;
}

function ClaimsBody({ data, nowMs, claims }: Readonly<{ data: ClaimsViewData; nowMs: number; claims: ReturnType<typeof useToastedClaims> }>) {
  const wallets = launchWalletsOf(data);
  const organize = data.mode === "ready";
  if (data.mode === "visitor" || data.mode === "no-account") {
    return <EmptyState icon={<WalletIcon />} action={data.mode === "no-account" ? <ContinueSetup /> : null} title={data.mode === "visitor" ? "Sign in to see your claims" : "Finish setting up your account"} />;
  }
  const launches = wallets === null || wallets.length > 0;
  return <div className={styles.claims}>
    {launches || data.creatorAccount ? <LaunchRewards foldFees={organize} addresses={wallets} active={data.mode === "ready"} hidden={data.hidden} claims={claims} claimWallet={data.claimWallet ?? null} creatorAccount={data.creatorAccount} creatorWallet={data.creatorWallet} /> : null}
    <ClaimsVesting claims={claims} data={data} nowMs={nowMs} organize={organize} />
    {data.retrySchedules ? (
      <ClaimsLoadError message={data.scheduleMessage} retry={data.retrySchedules} title="Couldn’t load your schedules" />
    ) : <ReceivedSchedules hasSchedule={data.vesting?.has_schedule === true} hidden={data.hidden} nowMs={nowMs} scope={data.scheduleScope} />}
    <HolderRewards data={data} nowMs={nowMs} />
    <CreatorIncome data={data} claims={claims} />
    {launches ? (
      <ClaimsSection fold={organize} title="Your launches" heading="pf-launches">
        <LaunchesBody data={data} />
      </ClaimsSection>
    ) : null}
  </div>;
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
    positionView(projectClaimPosition(position, claims), data.hidden, nowMs).right.kind === "claim",
  ) ?? [];
  const ready = holdings?.vestings.filter(row => vestingView(row, data.hidden, nowMs, claims).right.kind === "claim") ?? [];
  const readyIds = new Set(ready.map(row => row.schedule_id));
  const allocations = presaleAllocations(data, nowMs, claims, (data.holdings?.vestings ?? []).filter(row => !readyIds.has(row.schedule_id)));
  const known = organize && holdings !== null && !data.holdingsFailed;
  const listClasses = { list: styles.pfList, row: styles.posRow };
  return <>
    <section aria-labelledby="pf-claimable" className={styles.claimsPart}>
      <h3 className={styles.claimsH} id="pf-claimable">Presale claims</h3>
      {positions.length ? <PositionsList claims={claims} classes={listClasses} compact={phone} hidden={data.hidden} nowMs={nowMs} positions={positions} /> : null}
      {ready.length ? <VestingsList claims={claims} classes={listClasses} compact={phone} hidden={data.hidden} nowMs={nowMs} vestings={ready} /> : null}
      {known && positions.length === 0 && ready.length === 0 ? <EmptyState compact heading={3} icon={<WalletIcon />} title="No presale claims ready">Check your vesting schedules for upcoming unlocks.</EmptyState> : null}
      {known ? null : <PendingHoldings failed={data.holdingsFailed} message={data.holdingsErrorMessage} retry={data.retryHoldings} />}
    </section>
    {allocations === null ? null : <section aria-labelledby="pf-allocations" className={styles.claimsPart}>
      <h3 className={styles.claimsH} id="pf-allocations">Presale allocations</h3>
      {allocations}
    </section>}
  </>;
}

function presaleAllocations(data: ClaimsViewData, nowMs: number, claims: ReturnType<typeof useToastedClaims>, allocations: NonNullable<ClaimsViewData["holdings"]>["vestings"]) {
  if (data.mode === "visitor" || data.mode === "no-account") return null;
  // A failed or pending read is reported once, in the claimable section above; a second copy here would read as two separate failures.
  if (!data.holdings) return null;
  if (!allocations.length) return null;
  return <VestingsList claims={claims} classes={{ list: styles.pfList, row: styles.posRow }} hidden={data.hidden} nowMs={nowMs} vestings={allocations} />;
}

function PendingHoldings({ failed, message, retry }: Readonly<{ failed: boolean; message?: string; retry?: () => void }>) {
  return failed ? (
    <ClaimsLoadError message={message} retry={retry} title="Your holdings could not load" />
  ) : <PendingPanel label="Loading your holdings" />;
}
