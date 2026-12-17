import { ProfileScreen, type ProfileScreenProfile } from "./ProfileScreen";

/** The owner's range switch, on All, so the record card keeps its controls from the first frame. */
const loadingPeriod = { range: "all" as const, setRange: () => {}, result: { status: "loading" as const }, retry: () => {} };

/** Use the real page's layout for both route loading and session restoration. */
export function ProfileSkeleton({ callsign, nowMs, own, profile }: Readonly<{
  callsign: string;
  nowMs: number;
  own: boolean | null;
  profile?: ProfileScreenProfile;
}>) {
  return <ProfileScreen
    data={{ own: own === true, pnl: { status: "loading" }, period: own === true ? loadingPeriod : undefined }}
    loading
    nowMs={nowMs}
    onEdit={() => {}}
    onShare={() => {}}
    profile={profile ? { ...profile, private: own === null ? false : profile.private, portfolio_public: own === null ? false : profile.portfolio_public } : { callsign, display_name: null, avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: false }}
  />;
}
