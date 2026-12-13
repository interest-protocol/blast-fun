"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { SocialProfileEdit } from "@blast/core/web/contracts/profile-page.ts";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";

import { EditProfileSheet, type ProfilePreview } from "./profile/EditProfileSheet";
import { ProfileExport } from "./profile/ProfileExport";
import { ProfileScreen, type ProfileScreenProfile } from "./profile/ProfileScreen";
import { useProfileBoard } from "./profile/use-profile-board";
import { useAmountsHidden, useProfileOwnership, useMutuals, usePublicPortfolio, useProfilePnl } from "./profile/use-profile-data";
import { shellViewerOf } from "#web/components/blast-ui/shell-viewer.ts";
import { ProfileSkeleton } from "./profile/ProfileSkeleton";
import { useSocialViewer } from "./SignInGate";
import { useSocialAccount } from "./use-social-account";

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
 * layout (profile actions and the money pill from the shell's own portfolio
 * read) or the visitor layout (Follow, mutuals and an opt-in public portfolio).
 */
export function ProfileView({
  profile,
  nowMs,
}: Readonly<{
  profile: Omit<SocialProfile, "as_of">;
  nowMs: number;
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
  const mutuals = useMutuals(profile.callsign, own);
  const publicPortfolio = usePublicPortfolio(profile.callsign, !pending && !own && profile.portfolio_public);
  const pnl = useProfilePnl(profile.callsign, own, !pending && !profile.private && profile.portfolio_public);
  const hidden = useAmountsHidden();
  const api = { getAccessToken: viewer.getAccessToken ?? noToken };
  /*
   * The board's figures. On one's own profile they come from the shell's portfolio query, which is
   * already in flight for the header pill -- the profile adds no request of its own. On someone
   * else's they come from the opt-in public read above, which the privacy gate has already decided.
   */
  const board = useProfileBoard({
    own,
    signedIn: viewer.signedIn,
    accountId: viewer.signedIn && account.account ? shellViewerOf(account.account).accountId : null,
    getAccessToken: viewer.getAccessToken,
    publicPortfolio: publicPortfolio.status === "ready" ? publicPortfolio.value : null,
    pnl: pnl.status === "ready" ? pnl.value : null,
    hidden,
    callsign: profile.callsign,
  });
  // Do not flash the visitor layout while the browser restores the owner's session.
  if (pending) {
    return <ProfileSkeleton callsign={profile.callsign} nowMs={nowMs} own={viewer.callsign ? viewer.signedIn && viewer.callsign === profile.callsign : null} profile={profile} />;
  }
  return (
    <ProfileScreen
      data={{
        own,
        mutuals,
        pill: board.pill,
        positions: board.positions,
        columns: board.columns,
        hidden,
        exportControl: own ? <ProfileExport callsign={profile.callsign} portfolio={board.portfolio} /> : null,
      }}
      nowMs={nowMs}
      onEdit={() => setEditing(true)}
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
  );
}
