"use client";

import { useRecordVisit } from "#web/components/social/history/visits.ts";
import { useQuery } from "@tanstack/react-query";
import { fetchPreviewProfile } from "#web/components/social/profile/profile-client.ts";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { useEffect, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { SocialProfileEdit } from "@blast/core/web/contracts/profile-page.ts";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";

import type { ProfileEditField } from "#web/components/social/profile/edit-profile.ts";
import { EditProfileSheet, type ProfilePreview } from "#web/components/social/profile/EditProfileSheet.tsx";
import { ProfileScreen, type ProfileScreenProfile } from "./ProfileScreen.tsx";
import { shareProfile } from "#web/components/social/profile/share-profile.tsx";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { useAccountSwitchPending } from "#web/components/social/use-header-account-state.ts";
import { useShellMoney } from "#web/components/social/ShellDesktopHeader.tsx";
import { useAmountsHidden, useExpectedOwner, useProfileOwnership } from "#web/components/social/profile/use-profile-data.ts";
import { ProfileSkeleton } from "./ProfileSkeleton.tsx";
import { LOADING_READ, useOwnRead, usePublicRead } from "./use-profile-read.ts";
import { PENDING_WALLETS, useOwnWallets, usePublicWallets } from "./use-profile-wallets.ts";
import { SocialViewerProvider, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";

const noToken = async () => null;

type SavedDetails = Pick<SocialProfileEdit, "display_name" | "avatar_url" | "bio" | "links" | "cover_url" | "hide_x">;

/** A profile with the owner's details over it: their X account shows here as others see it. */
function withDetails(profile: ProfileScreenProfile, { hide_x, ...details }: SavedDetails | ProfilePreview, xHandle: string | null): ProfileScreenProfile {
  const next = { ...profile, ...details };
  return hide_x === undefined ? next : { ...next, x_handle: hide_x ? null : xHandle };
}

/**
 * The owner's saved details over the server's profile, and over those a
 * save's details shown before the server answers (taken back on a refusal).
 */
function useEditedProfile(profile: ProfileScreenProfile, own: boolean, xHandle: string | null): {
  confirmed: ProfileScreenProfile;
  shown: ProfileScreenProfile;
  setEdited: (edited: SavedDetails) => void;
  setPreview: (preview: ProfilePreview | null) => void;
} {
  const [edited, setEdited] = useState<SavedDetails | null>(null);
  const [preview, setPreview] = useState<ProfilePreview | null>(null);
  const confirmed = edited && own ? withDetails(profile, edited, xHandle) : profile;
  const shown = preview && own ? withDetails(confirmed, preview, xHandle) : confirmed;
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
  wallet = "",
}: Readonly<{
  profile: Omit<SocialProfile, "as_of">;
  nowMs: number;
  /** Whether this device may trade: a position's Sell is off without it. */
  trading?: boolean;
  /** The wallet the page opens on, or "" for all of them together. */
  wallet?: string;
}>) {
  const viewer = useSocialViewer();
  const router = useRouter();
  const client = useAppQueryClient();
  useEffect(() => {
    client.setQueryData(queryKeys.profiles.detail(profile.callsign), profile);
  }, [client, profile]);
  const account = useSocialAccount();
  const { own, pending } = useProfileOwnership(profile.callsign);
  const expected = useExpectedOwner(profile.callsign);
  useRecordVisit(pending || own ? null : { kind: "profile", key: profile.callsign });
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editField, setEditField] = useState<ProfileEditField>("name");
  const xHandle = account.account?.x_handle ?? null;
  const { confirmed, shown, setEdited, setPreview } = useEditedProfile(profile, own, xHandle);
  const api = { getAccessToken: viewer.getAccessToken ?? noToken };
  const share = (sheet: boolean) => shareProfile(profile.callsign, shown.display_name, sheet);
  // Do not flash the visitor layout while the browser restores the owner's session.
  if (pending) {
    return <ProfileSkeleton callsign={profile.callsign} nowMs={nowMs} own={expected} profile={profile} />;
  }
  if (!own) return <>
    <PageBack header />
    <VisitorProfile nowMs={nowMs} onShare={share} profile={shown} wallet={wallet} />
  </>;
  const screen = { nowMs, onShare: share };
  // The editor stays through a preview, so a save on its way still lands and a refused one keeps its draft.
  return <>
    {previewing ? <VisitorPreview {...screen} exit={() => setPreviewing(false)} profile={confirmed} /> : <OwnerProfile
      {...screen}
      onEdit={(field = "name") => {
        setEditField(field);
        setEditing(true);
      }}
      onPreview={() => setPreviewing(true)}
      profile={shown}
      trading={trading}
      wallet={wallet}
    />}
    <EditProfileSheet
      key={profile.callsign}
      api={api}
      avatarUrl={shown.avatar_url}
      coverUrl={shown.cover_url}
      callsign={profile.callsign}
      field={editField}
      onClose={() => setEditing(false)}
      onPreview={setPreview}
      onReopen={() => {
        setPreviewing(false);
        setEditing(true);
      }}
      onSaved={(edit) => {
        setEdited({ display_name: edit.display_name, avatar_url: edit.avatar_url, bio: edit.bio, links: edit.links, cover_url: edit.cover_url, hide_x: edit.hide_x });
        // A preview that asked before the save starts over, so an X account hidden since never stays on it.
        const seen = { queryKey: queryKeys.profiles.read(profile.callsign, "preview") };
        void client.cancelQueries(seen).then(() => client.resetQueries(seen));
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
      xHandle={xHandle}
    />
  </>;
}

type ScreenProps = Omit<ComponentProps<typeof ProfileScreen>, "data" | "loading">;

/** Your page: the header wallet live, any other linked wallet, or all of them together. */
function OwnerProfile({ trading, wallet, onPreview, ...screen }: ScreenProps & Readonly<{ trading: boolean; wallet: string; onPreview: () => void }>) {
  const hidden = useAmountsHidden();
  const switching = useAccountSwitchPending();
  const { portfolio, money, dock } = useShellMoney(trading, true);
  usePublishHeaderExtras({ buy: null, money, dock });
  const wallets = useOwnWallets(portfolio.address, wallet);
  const read = useOwnRead(portfolio, wallets, hidden);
  // What is owed belongs to the wallet in the header, so another wallet's page does not offer it.
  const rewards = !wallets.selected || wallets.selected === portfolio.address ? portfolio.commitments : null;
  return <ProfileScreen {...screen} data={{
    own: true, onPreview, hidden, portfolio, wallets,
    // While the header changes wallets the page keeps its frame and waits for the new one's figures.
    read: switching || wallets.choosing ? { ...LOADING_READ, period: read.period && { ...read.period, result: { status: "loading" } } } : read,
    claimable: switching ? null : rewards?.claimable_usd ?? null, subcent: rewards?.claimable_usd_subcent,
  }} />;
}

const shares = (profile: ProfileScreenProfile) => profile.portfolio_public && !profile.private;

function VisitorProfile({ wallet, ...screen }: Omit<ScreenProps, "onEdit"> & Readonly<{ wallet: string }>) {
  const { profile } = screen;
  const hidden = useAmountsHidden();
  const sharing = shares(profile);
  const wallets = usePublicWallets(profile.callsign, sharing, wallet);
  const read = usePublicRead(profile.callsign, sharing, wallets, hidden);
  return <ProfileScreen {...screen} data={{ own: false, hidden, wallets, read }} onEdit={() => {}} />;
}

/**
 * Your page as others see it. It mounts only the public readers: your balances never enter it.
 * The page keeps its frame while the public answer is on its way.
 */
function VisitorPreview({ exit, profile, ...screen }: Omit<ScreenProps, "onEdit"> & Readonly<{ exit: () => void }>) {
  const { callsign } = profile;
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
  const seen = identity.data;
  const hidden = useAmountsHidden();
  const sharing = !!seen && shares(seen);
  const wallets = usePublicWallets(callsign, sharing);
  const read = usePublicRead(callsign, sharing, wallets, hidden);
  const retry = () => void identity.refetch();
  // Until the public page answers, no list may say there is nothing on it.
  const unseen = identity.isError
    ? { wallets: { ...PENDING_WALLETS, pending: false, failed: true, retry }, read: { ...LOADING_READ, pnl: { status: "error" }, holdings: { status: "error" }, retry } } as const
    : { wallets: PENDING_WALLETS, read: LOADING_READ };
  return <SocialViewerProvider signedIn={false}>
    <ProfileScreen {...screen} profile={seen ?? profile} data={{
      own: false, preview: true, onPreview: exit, hidden, ...(seen ? { wallets, read } : unseen),
    }} onEdit={() => exit()} />
  </SocialViewerProvider>;
}
