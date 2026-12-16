"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useQuery } from "@tanstack/react-query";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { fetchPreviewProfile } from "#web/components/social/profile/profile-client.ts";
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
import { settingsQuery } from "#web/components/social/queries.ts";
import { SocialViewerProvider, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";

const noToken = async () => null;

/**
 * The owner's saved details over the server's profile, and over those a
 * save's details shown before the server answers (taken back on a refusal).
 */
function useEditedProfile(profile: ProfileScreenProfile, own: boolean): {
  confirmed: ProfileScreenProfile;
  shown: ProfileScreenProfile;
  setEdited: (edited: Pick<SocialProfileEdit, "display_name" | "avatar_url" | "bio" | "cover_url">) => void;
  setPreview: (preview: ProfilePreview | null) => void;
} {
  const [edited, setEdited] = useState<Pick<SocialProfileEdit, "display_name" | "avatar_url" | "bio" | "cover_url"> | null>(null);
  const [preview, setPreview] = useState<ProfilePreview | null>(null);
  const confirmed = edited && own ? { ...profile, ...edited } : profile;
  const shown = preview && own ? { ...confirmed, ...preview } : confirmed;
  return { confirmed, shown, setEdited, setPreview };
}

// Listen to confirmed Settings changes without fetching settings a second time.
function useConfirmedVisibility(accountId?: string) {
  const { getAccessToken } = useSocialViewer();
  const settings = useQuery({ ...settingsQuery(getAccessToken ?? noToken, accountId), enabled: false }, useAppQueryClient());
  if (!accountId || !settings.data) return;
  const isPrivate = settings.data.privacy === "private";
  return { private: isPrivate, portfolio_public: !isPrivate && settings.data.public_portfolio };
}

function useVisitorRecord(callsign: string, reading: boolean) {
  const portfolio = usePublicPortfolio(callsign, reading);
  const pnl = usePublicPnl(callsign, reading);
  const failure = portfolio.status === "error" ? portfolio : pnl.status === "error" ? pnl : null;
  const retryPublic = () => { portfolio.retry(); pnl.retry(); };
  return { publicPortfolio: failure ?? portfolio, pnl: failure ?? pnl, retryPnl: retryPublic, retryPublic };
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
  const visible = useConfirmedVisibility(own ? account.account?.account_id : undefined);
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const { confirmed, shown, setEdited, setPreview } = useEditedProfile(profile, own);
  const publicData = useVisitorRecord(profile.callsign, !pending && !own && !profile.private && profile.portfolio_public);
  const hidden = useAmountsHidden();
  const api = { getAccessToken: viewer.getAccessToken ?? noToken };
  const Screen = own ? OwnerProfile : ProfileScreen;
  // Do not flash the visitor layout while the browser restores the owner's session.
  if (pending) {
    return <ProfileSkeleton callsign={profile.callsign} nowMs={nowMs} own={viewer.callsign ? viewer.signedIn && viewer.callsign === profile.callsign : null} profile={profile} />;
  }
  if (own && previewing) {
    return <VisitorPreview callsign={profile.callsign} nowMs={nowMs} exit={() => setPreviewing(false)} />;
  }
  return (
    <>
      {!own && <PageBack header />}
      <Screen
        data={{
          own,
          onPreview: own ? () => setPreviewing(true) : undefined,
          ...publicData,
          hidden,
          trading,
        }}
        nowMs={nowMs}
        onEdit={() => setEditing(true)}
        onShare={() => void shareProfile(profile.callsign, shown.display_name)}
        profile={{ ...shown, ...visible }}
        sheet={
          own ? (
            <EditProfileSheet
              key={profile.callsign}
              api={api}
              avatarUrl={shown.avatar_url}
              callsign={profile.callsign}
              onClose={() => setEditing(false)}
              onPreview={setPreview}
              onReopen={() => setEditing(true)}
              onSaved={(edit) => {
                setEdited({ display_name: edit.display_name, avatar_url: edit.avatar_url, bio: edit.bio, cover_url: edit.cover_url });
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

// The preview mounts only the public readers. Owner balances and the editor never enter it.
function VisitorPreview({ callsign, nowMs, exit }: Readonly<{ callsign: string; nowMs: number; exit: () => void }>) {
  const identity = useQuery({
    queryKey: queryKeys.profiles.read(callsign, "preview"),
    queryFn: async ({ signal }) => {
      const result = await fetchPreviewProfile(callsign, signal);
      if (result.status !== "ok" || result.body.callsign !== callsign) throw new Error("Profile unavailable");
      return result.body;
    },
    gcTime: 0,
    retry: false,
  }, useAppQueryClient());
  const profile = identity.isSuccess ? identity.data : undefined;
  const reading = !!profile?.portfolio_public && !profile.private;
  const publicData = useVisitorRecord(callsign, reading);
  const hidden = useAmountsHidden();
  return <>
    <KitButton className={toolbar.action} size="sm" variant="line" onClick={exit}>Exit preview</KitButton>
    {identity.isPending ? <PendingPanel label="Reading public profile" /> : null}
    {identity.isError ? <KitButton size="sm" onClick={() => void identity.refetch()}>Retry public profile</KitButton> : null}
    {profile ? <SocialViewerProvider signedIn={false}><ProfileScreen profile={profile} nowMs={nowMs} data={{
      own: false, preview: true, hidden, ...publicData,
    }} onEdit={exit} onShare={() => void shareProfile(callsign, profile.display_name)} /></SocialViewerProvider> : null}
  </>;
}
