"use client";

import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { useEffect, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { SocialProfileEdit } from "@blast/core/web/contracts/profile-page.ts";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";

import { EditProfileSheet, type ProfilePreview } from "#web/components/social/profile/EditProfileSheet.tsx";
import { ProfileScreen, type ProfileScreenProfile } from "./ProfileScreen.tsx";
import { markWallet } from "#web/components/social/profile/wallet-mark.ts";
import { shareProfile } from "#web/components/social/profile/share-profile.tsx";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { useAccountSwitchPending } from "#web/components/social/use-header-account-state.ts";
import { useShellMoney } from "#web/components/social/ShellDesktopHeader.tsx";
import { useAccountRecord, usePeriodPnl, useAmountsHidden, useProfileOwnership, usePublicPortfolio, usePublicPnl, useWalletPnl } from "#web/components/social/profile/use-profile-data.ts";
import { ProfileSkeleton } from "./ProfileSkeleton.tsx";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";

const noToken = async () => null;

/**
 * The owner's saved details over the server's profile, and over those a
 * save's details shown before the server answers (taken back on a refusal).
 */
function useEditedProfile(profile: ProfileScreenProfile, own: boolean): {
  confirmed: ProfileScreenProfile;
  shown: ProfileScreenProfile;
  setEdited: (edited: Pick<SocialProfileEdit, "display_name" | "avatar_url" | "bio">) => void;
  setPreview: (preview: ProfilePreview | null) => void;
} {
  const [edited, setEdited] = useState<Pick<SocialProfileEdit, "display_name" | "avatar_url" | "bio"> | null>(null);
  const [preview, setPreview] = useState<ProfilePreview | null>(null);
  const confirmed = edited && own ? { ...profile, ...edited } : profile;
  const shown = preview && own ? { ...confirmed, ...preview } : confirmed;
  return { confirmed, shown, setEdited, setPreview };
}

/**
 * `/@<callsign>`: the public identity arrives from the server. Keep the page's
 * shared skeleton while the browser restores the viewer, then choose the owner
 * layout (Edit, the doors, and the viewer's own live positions) or the visitor
 * layout (Follow and an opt-in public portfolio).
 */
export function ProfileView({
  profile,
  nowMs,
  trading = false,
}: Readonly<{
  profile: Omit<SocialProfile, "as_of">;
  nowMs: number;
  /** Whether this device may trade: a position's Sell is off without it. */
  trading?: boolean;
}>) {
  const viewer = useSocialViewer();
  const router = useRouter();
  const client = useAppQueryClient();
  useEffect(() => {
    client.setQueryData(queryKeys.profiles.detail(profile.callsign), profile);
  }, [client, profile]);
  const account = useSocialAccount();
  const { own, pending } = useProfileOwnership(profile.callsign);
  const [editing, setEditing] = useState(false);
  const { confirmed, shown, setEdited, setPreview } = useEditedProfile(profile, own);
  const reading = !pending && !own && !profile.private && profile.portfolio_public;
  const portfolio = usePublicPortfolio(profile.callsign, reading);
  const pnl = usePublicPnl(profile.callsign, reading);
  const failure = portfolio.status === "error" ? portfolio : pnl.status === "error" ? pnl : null;
  const retryPublic = () => { portfolio.retry(); pnl.retry(); };
  const hidden = useAmountsHidden();
  const api = { getAccessToken: viewer.getAccessToken ?? noToken };
  const Screen = own ? OwnerProfile : ProfileScreen;
  // Do not flash the visitor layout while the browser restores the owner's session.
  if (pending) {
    return <ProfileSkeleton callsign={profile.callsign} nowMs={nowMs} own={viewer.callsign ? viewer.signedIn && viewer.callsign === profile.callsign : null} profile={profile} />;
  }
  return (
    <>
      {!own && <PageBack header />}
      <Screen
        data={{
          own,
          retryPublic,
          publicPortfolio: failure ?? portfolio,
          pnl: failure ?? pnl,
          retryPnl: retryPublic,
          hidden,
          trading,
        }}
        nowMs={nowMs}
        onEdit={() => setEditing(true)}
        onShare={() => void shareProfile(profile.callsign, shown.display_name)}
        profile={shown}
        sheet={
          own ? (
            <EditProfileSheet
              api={api}
              avatarUrl={shown.avatar_url}
              callsign={profile.callsign}
              onClose={() => setEditing(false)}
              onPreview={setPreview}
              onReopen={() => setEditing(true)}
              onSaved={(edit) => {
                setEdited({ display_name: edit.display_name, avatar_url: edit.avatar_url, bio: edit.bio });
                const callsignChanged = edit.callsign && edit.callsign !== profile.callsign;
                // Refresh the shell only for details carried by `me`.
                if (callsignChanged || edit.display_name !== confirmed.display_name || edit.avatar_url !== confirmed.avatar_url) {
                  account.refresh();
                }
                if (callsignChanged) {
                  void client.invalidateQueries({ queryKey: queryKeys.profiles.all });
                  router.replace(`/@${edit.callsign}`);
                }
              }}
              open={editing}
            />
          ) : null
        }
      />
    </>
  );
}

function OwnerProfile(props: ComponentProps<typeof ProfileScreen>) {
  const switchingWallet = useAccountSwitchPending();
  const { portfolio, money, runners } = useShellMoney(props.data.trading === true, true);
  usePublishHeaderExtras({ buy: null, money });
  const snapshot = useWalletPnl(portfolio.address);
  const pnl = snapshot.status === "ready" ? { ...snapshot, value: markWallet(snapshot.value, portfolio.liveMarks) } : snapshot;
  const record = useAccountRecord(portfolio.address, pnl, !portfolio.address && portfolio.positions === "pending");
  const rewards = portfolio.commitments;
  const period = usePeriodPnl(Boolean(props.data.hidden));
  if (switchingWallet) return <ProfileSkeleton callsign={props.profile.callsign} nowMs={props.nowMs} own profile={props.profile} />;
  return <>
    <ProfileScreen {...props} key={portfolio.positionOwner} data={{
      ...props.data, ownerPortfolio: portfolio, period,
      walletPnl: pnl,
      pnl: portfolio.positions === "unavailable" && !portfolio.address && record.status === "none" ? { status: "error" } : record,
      retryPnl: record.status === "none" ? portfolio.retryHoldings : record.retry,
      claimable: rewards?.claimable_usd ?? null, subcent: rewards?.claimable_usd_subcent,
    }} />
    {runners}
  </>;
}
