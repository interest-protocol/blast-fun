"use client";

import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useQuery } from "@tanstack/react-query";
import { ButtonLink } from "#web/components/blast-ui/Button.tsx";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useAmountsHidden, useHydrated, useMePresales } from "../profile/use-profile-data";
import { creatorCommitmentQuery, portfolioQuery, walletQuery } from "../queries";
import { useSignInGate, useSocialViewer } from "../SignInGate";
import { useCreatorEarnings } from "../creator-earnings/use-creator-earnings";
import { usePayoutToasts, useRewards } from "../rewards/use-rewards";
import { useSocialAccount, type UseSocialAccount } from "../use-social-account";
import type { CreatorAccountRead, CreatorWalletRead } from "../launch-rewards/LaunchRewards";
import { RewardRoundsProvider } from "../rewards/RewardsPage";
import { ClaimsView, type ClaimsViewData, type ClaimsMode } from "./ClaimsView";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { BackBar } from "../profile/BackBar.tsx";

const noToken = async () => null;

export function ClaimsScreen({ nowMs, embedded = false }: Readonly<{ nowMs: number; embedded?: boolean }>) {
  const currentTime = useNow(nowMs, 30_000);
  const viewer = useSocialViewer();
  const hydrated = useHydrated();
  const { status, account: liveAccount } = useSocialAccount();
  const account = viewer.signedIn ? liveAccount : null;
  const client = useAppQueryClient();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const active = hydrated && account !== null;
  const balance = useQuery({ ...portfolioQuery(getAccessToken), enabled: active }, client);
  const blastWallet = useQuery({ ...walletQuery(getAccessToken), enabled: active }, client);
  const commitment = useQuery({ ...creatorCommitmentQuery(getAccessToken), enabled: active }, client);
  const me = useMePresales(active, true);
  const hidden = useAmountsHidden();
  const rewards = useRewards();
  const creatorEarnings = useCreatorEarnings(active);
  usePayoutToasts(rewards.view?.latest ?? null);
  const holdings = me.status === "ready" ? me.value : null;
  const state = portfolioState({ hydrated, signedIn: viewer.signedIn, status, account, portfolio: balance.data ?? null, failed: balance.isError });

  return (
    <>
      {embedded ? null : <BackBar href={viewer.callsign ? profilePath(viewer.callsign) : "/"} label={viewer.callsign ? "Profile" : "Home"} pageHead={false} />}
      <PageHeader title="Claims" />
      {state.mode === "visitor" ? <SignIn /> : null}
      <RewardRoundsProvider meta={rewards.meta}><ClaimsView
        data={{
          ...state,
          vesting: balance.data?.vesting,
          holdingsErrorMessage: me.status === "error" ? me.message : undefined,
          retryHoldings: me.retry,
          holdings,
          holdingsFailed: me.status === "error",
          hidden,
          creatorEarnings,
          launchWallets: account?.wallets.map((wallet) => wallet.address),
          claimWallet: blastWallet.data?.address ?? null,
          creatorWallet: walletRead(blastWallet),
          creatorAccount: commitmentRead(commitment),
          rewards: rewardSectionData(rewards),
        }}
        nowMs={currentTime}
      /></RewardRoundsProvider>
    </>
  );
}

function portfolioState({ hydrated, signedIn, status, account, portfolio, failed }: Readonly<{
  hydrated: boolean;
  signedIn: boolean;
  status: UseSocialAccount["status"];
  account: UseSocialAccount["account"];
  portfolio: SocialPortfolio | null;
  failed: boolean;
}>): Pick<ClaimsViewData, "mode" | "portfolio"> {
  let mode: ClaimsMode;
  if ((!hydrated && !portfolio) || status === "loading") mode = "loading";
  else if (!signedIn || status === "signed_out") mode = "visitor";
  else if (!account && status !== "error") mode = "no-account";
  else mode = "ready";
  // An account or portfolio read failure must not leave the page waiting forever.
  return { mode, portfolio: status === "error" || (failed && !portfolio) ? "error" : portfolio ? "ready" : "loading" };
}

/** A visitor's sign-in, returning here; nothing while signed in or while the session is pending. */
function SignIn() {
  const gate = useSignInGate();
  if (gate.signedIn || gate.sessionPending) return null;
  return <ButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} variant="primary">Sign in</ButtonLink>;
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
  return { errorMessage: rewards.errorMessage, status: rewards.status, coins: rewards.view?.coins ?? [], latest: rewards.view?.latest ?? [], retry: rewards.retry };
}
