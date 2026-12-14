"use client";

import { PublicSchedule } from "#web/components/blast-ui/blocks/profile/PublicSchedule.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useQuery } from "@tanstack/react-query";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useHomeWalletPortfolio } from "#web/components/social/app-home/use-trading-portfolio.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useAmountsHidden, useHydrated, useMePresales } from "#web/components/social/profile/use-profile-data.ts";
import { creatorCommitmentQuery, walletQuery } from "#web/components/social/queries.ts";
import { useSignInGate, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useCreatorEarnings } from "#web/components/social/creator-earnings/use-creator-earnings.ts";
import { usePayoutToasts, useRewards } from "#web/components/social/rewards/use-rewards.ts";
import { useSocialAccount, type UseSocialAccount } from "#web/components/social/use-social-account.ts";
import type { CreatorAccountRead, CreatorWalletRead } from "#web/components/social/launch-rewards/LaunchRewards.tsx";
import { RewardRoundsProvider } from "#web/components/social/rewards/RewardsPage.tsx";
import { ClaimsView, type ClaimsMode } from "./ClaimsView";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { BackBar } from "#web/components/social/profile/BackBar.tsx";

const noToken = async () => null;

export function ClaimsScreen({ nowMs, embedded = false }: Readonly<{ nowMs: number; embedded?: boolean }>) {
  const currentTime = useNow(nowMs, 30_000);
  const viewer = useSocialViewer();
  const hydrated = useHydrated();
  const { status, refresh, message, account: liveAccount } = useSocialAccount();
  const account = viewer.signedIn ? liveAccount : null;
  const client = useAppQueryClient();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const active = hydrated && !viewer.sessionPending && account !== null;
  const balance = useHomeWalletPortfolio(active);
  const blastWallet = useQuery({ ...walletQuery(getAccessToken), enabled: active }, client);
  const commitment = useQuery({ ...creatorCommitmentQuery(getAccessToken), enabled: active }, client);
  const presales = useClaimHoldings(active, blastWallet);
  const hidden = useAmountsHidden();
  const rewards = useRewards();
  const creatorEarnings = useCreatorEarnings(active);
  usePayoutToasts(rewards.view?.latest ?? null, hidden);
  const mode = claimsMode(hydrated && !viewer.sessionPending, viewer.signedIn, status, account);
  if (mode === "error") {
    return <ClaimsLoadError message={message} retry={refresh} title="Your account could not load" />;
  }


  return (
    <>
      {embedded ? null : <BackBar href={viewer.callsign ? profilePath(viewer.callsign) : "/"} label={viewer.callsign ? "Profile" : "Home"} pageHead={false} />}
      <PageHeader title="Claims" />
      {mode === "visitor" ? <SignIn /> : null}
      <RewardRoundsProvider meta={rewards.meta}><ClaimsView
        data={{
          mode,
          scheduleScope: balance.address,
          retrySchedules: scheduleRetry(balance),
          scheduleMessage: balance.holdingsMessage,
          vesting: balance.portfolio?.vesting,
          ...presales,
          hidden,
          creatorEarnings,
          launchWallets: account?.wallets.map((wallet) => wallet.address),
          creatorWallet: walletRead(blastWallet),
          creatorAccount: commitmentRead(commitment),
          rewards: rewardSectionData(rewards),
        }}
        nowMs={currentTime}
      /></RewardRoundsProvider>
      <PublicSchedule />
    </>
  );
}

function useClaimHoldings(active: boolean, wallet: Readonly<{
  data?: { address: string | null }; isError: boolean; error: unknown; isPending: boolean; refetch: () => Promise<unknown>;
}>) {
  const address = wallet.isError ? null : wallet.data?.address;
  const me = useMePresales(active && Boolean(address), true, address ?? undefined);
  if (!address) return {
    claimWallet: null, holdings: null, holdingsFailed: active && !wallet.isPending,
    holdingsErrorMessage: publicErrorMessage(wallet.error, "Connect a wallet to see your claims."),
    retryHoldings: () => void wallet.refetch(),
  };
  return {
    claimWallet: address, holdings: me.status === "ready" && me.value.wallet === address ? me.value : null,
    holdingsFailed: me.status === "error", holdingsErrorMessage: me.status === "error" ? me.message : undefined,
    retryHoldings: me.retry,
  };
}

function scheduleRetry(balance: ReturnType<typeof useHomeWalletPortfolio>) {
  return balance.shellState || balance.portfolio?.unavailable.includes("vesting") ? balance.retryHoldings : undefined;
}

function claimsMode(ready: boolean, signedIn: boolean, status: UseSocialAccount["status"], account: UseSocialAccount["account"]): ClaimsMode | "error" {
  if (!ready || status === "loading") return "loading";
  if (!signedIn || status === "signed_out") return "visitor";
  if (account) return "ready";
  return status === "error" ? "error" : "no-account";
}

/** A visitor's sign-in, returning here; nothing while signed in or while the session is pending. */
function SignIn() {
  const gate = useSignInGate();
  if (gate.signedIn || gate.sessionPending) return null;
  return <KitButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} variant="primary">Sign in</KitButtonLink>;
}

type Read<Data> = Readonly<{ data: Data | undefined; isError: boolean; refetch: () => Promise<unknown> }>;

/** The account's creator commitment read as Rewards shows it (LP-17): pending, ready or failed with a retry. */
function commitmentRead(read: Read<string>): CreatorAccountRead {
  if (read.data !== undefined) return { status: "ready", commitment: read.data };
  return read.isError ? { status: "failed", retry: () => void read.refetch() } : { status: "loading" };
}

/** The Blast wallet read the same way: a pending or failed read is never "no creator rights". */
function walletRead(read: Read<Readonly<{ address: string | null }>>): CreatorWalletRead {
  if (read.data !== undefined) return { status: "ready", address: read.data.address };
  return read.isError ? { status: "failed", retry: () => void read.refetch() } : { status: "loading" };
}

function rewardSectionData(rewards: ReturnType<typeof useRewards>) {
  return { errorMessage: rewards.errorMessage, status: rewards.status, coins: rewards.view?.coins ?? [], waitingComplete: rewards.view?.waitingComplete, latest: rewards.view?.latest ?? [], retry: rewards.retry };
}
