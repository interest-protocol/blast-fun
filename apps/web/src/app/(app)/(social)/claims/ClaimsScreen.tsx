"use client";

import { BackBar } from "#web/components/blast-ui/PageBack.tsx";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAmountsHidden, useHydrated } from "#web/components/social/profile/use-profile-data.ts";
import { RewardRoundsProvider, RewardsSection } from "#web/components/social/rewards/RewardsPage.tsx";
import { usePayoutToasts, useRewards } from "#web/components/social/rewards/use-rewards.ts";
import { claimView, claimWord } from "#web/components/social/signals/use-claims-to-do.ts";
import type { ToDo } from "#web/components/social/signals/signals-model.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useSocialAccount, type UseSocialAccount } from "#web/components/social/use-social-account.ts";
import { ClaimsView, type ClaimsMode } from "./ClaimsView.tsx";
import { useClaimsPage } from "./use-claims-page.ts";
import styles from "./Claims.module.css";

export function ClaimsScreen({ nowMs, embedded = false }: Readonly<{ nowMs: number; /** A tool of the profile, which has its own way back. */ embedded?: boolean }>) {
  const now = useNow(nowMs, 30_000);
  const viewer = useSocialViewer();
  const hydrated = useHydrated();
  const { status, refresh, message, account: live } = useSocialAccount();
  const ready = hydrated && !viewer.sessionPending;
  const account = ready && viewer.signedIn ? live : null;
  const hidden = useAmountsHidden();
  const run = useShellActions();
  const { claims, page: read } = useClaimsPage(account, now);
  const rewards = useRewards();
  usePayoutToasts(rewards.view?.latest ?? null, hidden);
  // One page, one message: whichever read failed, one press asks again.
  const page = rewards.status === "error" ? { ...read, failed: true, retry: () => { read.retry(); rewards.retry(); } } : read;
  const mode = claimsMode(ready, viewer.signedIn, status, account);
  if (mode === "error") return <ClaimsLoadError message={message} retry={refresh} title="Your account couldn’t load" />;

  const act = ({ act: press, name, href, mark }: ToDo) => {
    if (press.kind === "wallet") return <KitButton aria-label={`Set up your wallet to claim: ${name}, ${mark.symbol}`} className={styles.do} onClick={() => { run("openFund"); }} size="lg" variant="primary">Set up</KitButton>;
    if (press.kind !== "claim") return <KitButtonLink aria-label={`View claim: ${name}, ${mark.symbol}`} className={styles.do} href={href} size="lg">View</KitButtonLink>;
    const view = claimView(claims, press.target);
    const word = claimWord(view);
    const still = view.state === "claiming" || word === "Claimed" || word === "Sent";
    const said = `${word}: ${name}, ${mark.symbol}`;
    return <KitButton aria-disabled={still || undefined} aria-label={said} className={styles.do} loading={view.state === "claiming"} loadingLabel={said}
      onClick={still ? undefined : () => claims.run(press.target)} size="lg" variant={word === "Sent" ? "default" : "primary"}>{word}</KitButton>;
  };
  return <>
    {embedded ? null : <BackBar href={viewer.callsign ? profilePath(viewer.callsign) : "/"} label={viewer.callsign ? "Profile" : "Home"} />}
    <PageHeader title="Claims" />
    <ClaimsView act={act} hidden={hidden} mode={mode} page={page}><HolderRewards hidden={hidden} nowMs={now} rewards={rewards} /></ClaimsView>
  </>;
}

/** Rewards pay themselves, so they are only to see, and only once a coin paid or owes some. */
function HolderRewards({ rewards: { meta, view, retry }, hidden, nowMs }: Readonly<{ rewards: ReturnType<typeof useRewards>; hidden: boolean; nowMs: number }>) {
  if (!view?.coins.length) return null;
  return <section className={styles.rewards}>
    <h2>Holder rewards</h2>
    <RewardRoundsProvider meta={meta}>
      <RewardsSection data={{ mode: "ready", status: "ready", coins: view.coins, latest: view.latest, retry }} hidden={hidden} nowMs={nowMs} />
    </RewardRoundsProvider>
  </section>;
}

function claimsMode(ready: boolean, signedIn: boolean, status: UseSocialAccount["status"], account: UseSocialAccount["account"]): ClaimsMode | "error" {
  if (!ready || status === "loading") return "loading";
  if (!signedIn || status === "signed_out") return "visitor";
  if (account) return "ready";
  return status === "error" ? "error" : "no-account";
}
