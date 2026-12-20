"use client";
import { useContext } from "react";
import { SocialAccountContext } from "#web/components/social/use-social-account";
import { useSocialViewer } from "#web/components/social/SignInGate";
import { useAccountSwitchPending } from "#web/components/social/use-header-account-state";
import { Leaderboard } from "#web/components/blast-ui/blocks/leaderboard/Leaderboard";
import { saleHour } from "#web/components/social/profile/sale-hour.ts";
import { SaleHourContext, TradeOwnerContext } from "#web/components/blast-ui/blocks/leaderboard/card-session";

function useShareAccount() {
  const session = useContext(SocialAccountContext);
  const viewer = useSocialViewer();
  const switching = useAccountSwitchPending();
  if (
    switching ||
    !viewer.signedIn ||
    viewer.signingOut ||
    viewer.sessionPending ||
    !viewer.sessionIdentity ||
    viewer.sessionIdentity !== session?.sessionIdentity ||
    session.sessionStatus !== "authenticated" ||
    session.status !== "ready" ||
    !session.account ||
    session.account.callsign !== viewer.callsign
  )
    return null;
  return session.account;
}

export default function LeaderboardScreen() {
  const account = useShareAccount();
  return (
    <TradeOwnerContext.Provider value={account}>
      <SaleHourContext.Provider value={saleHour}><Leaderboard /></SaleHourContext.Provider>
    </TradeOwnerContext.Provider>
  );
}
