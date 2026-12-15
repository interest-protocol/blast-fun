"use client";

import { PnlCardDialog } from "#web/components/blast-ui/blocks/profile/pnl-card-dialog.ts";

import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { copyProfileLink } from "#web/components/social/profile/share-profile.tsx";
import { personName } from "@blast/core/web/format.ts";
import clsx from "clsx";
import { lazy, use, type ReactNode } from "react";

import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { HoverTip } from "#web/components/blast-ui/kit/HoverTip.tsx";
import hoverTipStyles from "#web/components/blast-ui/kit/HoverTip.module.css";
import { VERIFIED_CHECK_PATH } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Tag } from "#web/components/blast-ui/kit/Tag.tsx";
import { BoltIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { GearIcon, MailIcon, PenIcon, ShareIcon } from "#web/components/blast-ui/blocks/profile/identity-actions.tsx";
import { ProfileBoard, ProfileIdentity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileCrewCard } from "#web/components/social/profile/ProfileCrewCard.tsx";
import { ProfileTools } from "./ProfileTools.tsx";
import { openProfileTool, useProfileTool } from "#web/components/social/profile/profile-tool.ts";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

import { WarmAccountSettingsContext } from "#web/components/social/settings/use-account-settings-sync.ts";
import type { PositionPortfolio } from "./ProfilePositions.tsx";
import { useMutuals } from "#web/components/social/profile/use-profile-data.ts";
import { mutualsLine } from "#web/components/social/profile/profile-model.ts";
import { LockIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { ProfileConnectionCounts } from "./ProfileConnectionCounts";
import { ProfileFollow } from "./ProfileFollow.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import { ProfileTabs, type ProfileHoldings } from "./ProfileTabs";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import type { Loadable, usePeriodPnl } from "#web/components/social/profile/use-profile-data.ts";

const CardSheet = lazy(() => import("#web/components/social/profile/PnlCardSheet.tsx"));

export type ProfileScreenProfile = Omit<SocialProfile, "as_of">;

export type ProfileScreenData = Readonly<{
  /** The viewer owns this profile (browser only). */
  own: boolean;
  /** Another account's opt-in public portfolio; `none` on one's own profile, which reads its own. */
  publicPortfolio?: Loadable<SocialPortfolio>;
  pnl?: Loadable<SocialPnl>;
  period?: ReturnType<typeof usePeriodPnl>;
  walletPnl?: Loadable<SocialPnl>;
  retryPnl?: () => void;
  retryPublic?: () => void;
  /** What is owed and not yet claimed, in dollars; null when nothing is owed or it cannot be read. */
  claimable?: string | null;
  subcent?: number;
  ownerPortfolio?: PositionPortfolio;
  hidden?: boolean;
  /** Whether this device may trade: Sell is off without it. */
  trading?: boolean;
}>;

/** Your own card acts on itself; on someone else's, Follow takes Edit's place. */
function Actions({ own, callsign, onEdit, onShare }: Readonly<{
  own: boolean;
  callsign: string;
  onEdit: () => void;
  onShare: () => void;
}>) {
  return (
    <>
      {own
        ? <KitButton aria-label="Edit profile" icon={<PenIcon />} onClick={onEdit} size="sm" variant="line">Edit</KitButton>
        : <ProfileFollow callsign={callsign} />}
      <KitButton icon={<ShareIcon />} onClick={onShare} size="sm" variant="line">Share</KitButton>
      <CopyButton label="Copy profile link" onCopy={() => copyProfileLink(callsign)} size="chip" />
    </>
  );
}

/** Owner-only sections keep the same identity and wallet context. */
function Doors() {
  const warm = use(WarmAccountSettingsContext);
  return (
    <>
      <KitButtonLink id="profile-link-settings" href="#settings" onClick={openProfileTool} onFocus={warm} onPointerEnter={warm} icon={<GearIcon />} compactOnPhone size="sm" variant="text">Settings</KitButtonLink>
      <KitButtonLink id="profile-link-invites" href="#invites" onClick={openProfileTool} icon={<MailIcon />} compactOnPhone size="sm" variant="text">Invites</KitButtonLink>
      <KitButtonLink id="profile-link-claims" href="#claims" onClick={openProfileTool} icon={<BoltIcon />} compactOnPhone size="sm" variant="text">Claims</KitButtonLink>
      <KitButtonLink id="profile-link-vesting" href="/vesting" icon={<LockIcon />} compactOnPhone size="sm" variant="text">Vesting</KitButtonLink>
    </>
  );
}

/** Their X account, beside the handle. */
function XLink({ handle }: Readonly<{ handle: string }>) {
  return (
    <a aria-label={`@${handle} on X (opens in a new tab)`} href={`https://x.com/${encodeURIComponent(handle)}`} rel="noopener noreferrer" target="_blank">
      <XLogo />
    </a>
  );
}

function Mutuals({ callsign }: Readonly<{ callsign: string }>) {
  const result = useMutuals(callsign, false);
  return result.status === "ready" ? mutualsLine(result.value) : null;
}

function ActivityStatus({ own, profile }: Readonly<{ own: boolean; profile: ProfileScreenProfile }>) {
  if (own) return <span>{profile.private ? "Private account" : "Sharing activity"}</span>;
  return profile.private ? null : <Mutuals callsign={profile.callsign} />;
}

function Identity({ loading, onEdit, onShare, own, profile }: Readonly<{
  loading: boolean; onEdit: () => void; onShare: () => void; own: boolean; profile: ProfileScreenProfile;
}>) {
  const squatting = isUnverifiedAnsem(profile);
  const name = personName(profile);
  return (
      <ProfileIdentity
        actions={<Actions callsign={profile.callsign} onEdit={onEdit} onShare={onShare} own={own} />}
        avatar={<AvatarBall decorative name={name || profile.callsign} size="xl" src={profile.avatar_url} toneKey={profile.callsign} />}
        bio={profile.bio}
        doors={own ? <Doors /> : null}
        handle={profile.callsign}
        mark={profile.verified && !squatting ? <AccountCheck /> : null}
        name={loading ? name || "…" : name}
        stats={<>
          <ProfileConnectionCounts inline own={own} profile={profile} />
          {loading ? null : <ActivityStatus own={own} profile={profile} />}
        </>}
        tag={!loading && squatting ? <Tag>Unverified</Tag> : null}
        x={profile.x_handle ? <XLink handle={profile.x_handle} /> : null}
      />
  );
}

function holdingsFor(profile: ProfileScreenProfile, data: ProfileScreenData, pnl: Loadable<SocialPnl>): ProfileHoldings | null {
  if (data.own) return { kind: "own", portfolio: data.ownerPortfolio, pnl: data.walletPnl ?? pnl, callsign: profile.callsign };
  if (!profile.portfolio_public) return null;
  return { kind: "public", retry: data.retryPublic, hidden: data.hidden, name: personName(profile), portfolio: data.publicPortfolio ?? { status: "none" } };
}

export function ProfileScreen({
  profile,
  data,
  nowMs,
  onEdit,
  onShare,
  sheet,
  loading = false,
}: Readonly<{
  profile: ProfileScreenProfile;
  data: ProfileScreenData;
  nowMs: number;
  onEdit: () => void;
  onShare: () => void;
  sheet?: ReactNode;
  loading?: boolean;
}>) {
  const { own, hidden = false, pnl = { status: "none" } } = data;
  const name = personName(profile);
  const recordAllowed = own || (!profile.private && profile.portfolio_public);
  const closed = profile.private && !own;
  const tool = useProfileTool(own && !loading);
  return (
    <ProfileBoard busy={loading} label={loading ? "Loading profile" : own ? "Your profile" : `${name}'s profile`}>
      <Identity loading={loading} onEdit={onEdit} onShare={onShare} own={own} profile={profile} />
      {!loading && !tool ? <ProfileCrewCard key={profile.callsign} callsign={profile.callsign} own={own} /> : null}
      {tool ? <ProfileTools callsign={profile.callsign} tool={tool} nowMs={nowMs} /> : null}
      {closed ? (
        <PrivateNote />
      ) : (
        <PnlCardDialog value={props => <CardSheet {...props} />}>
          <div hidden={!!tool} className={styles.overview}>
            {recordAllowed ? <ProfileRecordCard onClaim={openProfileTool} period={data.period} claimable={data.claimable ?? null} subcent={data.subcent} hidden={hidden} own={own} ownerCallsign={profile.callsign} pnl={pnl} retry={data.retryPnl} /> : null}
            <ProfileTabs
              callsign={profile.callsign}
              holdings={holdingsFor(profile, data, pnl)}
              loading={loading}
              nowMs={nowMs}
              own={own}
            />
          </div>
        </PnlCardDialog>
      )}
      {sheet}
    </ProfileBoard>
  );
}

/**
 * A name worth squatting (OA-8): `ansem` carries no check until the account's X link is
 * @blknoiz06 itself, so a linked lookalike cannot borrow the mark. The handle then says so.
 */
function isUnverifiedAnsem(profile: Readonly<{ callsign: string; verified: boolean; x_handle: string | null }>): boolean {
  return profile.callsign === "ansem" && (!profile.verified || profile.x_handle?.toLowerCase() !== "blknoiz06");
}

/**
 * The account check: this account has a linked X (OA-8), which is not a coin's "Team verified by
 * Blast", so it carries its own words on hover (Jose, 2026-12-09: a tooltip on every mark).
 */
function AccountCheck() {
  return (
    <HoverTip say="X account linked">
      <svg aria-label="Verified" className={clsx("k-vb", hoverTipStyles.trigger)} role="img" viewBox="0 0 24 24">
        <path d={VERIFIED_CHECK_PATH} fillRule="evenodd" />
      </svg>
    </HoverTip>
  );
}

/** A private account: its actions never carry its name, so the page says so instead of showing nothing. */
function PrivateNote() {
  return (
    <section className={clsx("k-card", styles.privateNote)}>
      <span className={styles.ico}><LockIcon /></span>
      <b>This account is private</b>
      <span>Their actions don&apos;t appear on Blast.</span>
    </section>
  );
}
