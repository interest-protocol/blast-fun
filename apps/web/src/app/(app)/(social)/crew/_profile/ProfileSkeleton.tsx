import { ProfileScreen, type ProfileScreenProfile } from "./ProfileScreen.tsx";
import { LOADING_READ, PRIVATE_READ } from "./use-profile-read.ts";
import { PENDING_WALLETS } from "./use-profile-wallets.ts";

/** The owner's range switch, on All, so the record card keeps its controls from the first frame. */
const loadingPeriod = { range: "all" as const, setRange: () => {}, result: { status: "loading" as const }, retry: () => {} };

/** Use the real page's layout for both route loading and session restoration. */
export function ProfileSkeleton({ callsign, nowMs, own, profile }: Readonly<{
  callsign: string;
  nowMs: number;
  own: boolean | null;
  profile?: ProfileScreenProfile;
}>) {
  // Until we know who is looking (`null`), nothing says private: it may be the owner's own page.
  const yours = own === true;
  // Someone who shares no portfolio has no wallet line, so none is held for them.
  const shares = yours || !profile || (profile.portfolio_public && !profile.private);
  const wallets = shares ? PENDING_WALLETS : { ...PENDING_WALLETS, pending: false };
  return <ProfileScreen
    data={{ own: yours, read: yours ? { ...LOADING_READ, period: loadingPeriod } : shares || own === null ? LOADING_READ : PRIVATE_READ, wallets }}
    loading={profile ? "viewer" : "profile"}
    nowMs={nowMs}
    onEdit={() => {}}
    onShare={() => {}}
    // Until the account is known, an empty set of links offers nothing to add.
    profile={profile ?? { callsign, display_name: null, avatar_url: null, links: {}, x_handle: null, verified: false, private: false, portfolio_public: false }}
  />;
}
