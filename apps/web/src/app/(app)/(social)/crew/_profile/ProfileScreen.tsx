"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { PnlCardDialog } from "#web/components/blast-ui/blocks/profile/pnl-card-dialog.ts";

import { CopyButton, CopyGlyph, CopyLabel, CopyStatus, useCopy } from "#web/components/blast-ui/CopyButton.tsx";
import { copyProfileLink, type ShareOutcome } from "#web/components/social/profile/share-profile.tsx";
import { personName } from "@blast/core/web/format.ts";
import clsx from "clsx";
import { lazy, use, useState, type ReactNode } from "react";

import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { HoverTip } from "#web/components/blast-ui/kit/HoverTip.tsx";
import hoverTipStyles from "#web/components/blast-ui/kit/HoverTip.module.css";
import { VERIFIED_CHECK_PATH } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Tag } from "#web/components/blast-ui/kit/Tag.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { DotsIcon, EyeIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { PenIcon, ShareIcon } from "#web/components/blast-ui/blocks/profile/identity-actions.tsx";
import { ProfileBoard, ProfileIdentity, ProfileMenu, ProfilePhoneMenu } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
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
import { ProfileConnectionCounts } from "./ProfileConnectionCounts";
import { ProfileFollow } from "./ProfileFollow.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import { ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { HoldingsList, ProfileTabs, type ProfileHoldings } from "./ProfileTabs";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import type { Loadable, usePeriodPnl } from "#web/components/social/profile/use-profile-data.ts";

/** A Share press: `sheet` offers the device's share sheet; the answer says whether the link was copied instead. */
export type ShareAction = (sheet: boolean) => ShareOutcome | Promise<ShareOutcome> | void;

const CardSheet = lazy(() => import("#web/components/social/profile/PnlCardSheet.tsx"));

export type ProfileScreenProfile = Omit<SocialProfile, "as_of">;

export type ProfileScreenData = Readonly<{
  preview?: boolean;
  onPreview?: () => void;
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

/**
 * One Share control: the share sheet where the device has one, otherwise the link on the clipboard, confirmed in place
 * ("Link copied", its width held from the start so nothing moves).
 */
function ShareButton({ onShare, variant }: Readonly<{ onShare: ShareAction; variant: "text" | "line" }>) {
  // The phone's text button opens the share sheet; the desktop's line button copies the link.
  const { copied, copy } = useCopy(async () => await onShare(variant === "text") === "copied", "Copying is blocked here. Copy the address from the bar.");
  return <>
    <KitButton aria-label={copied ? "Link copied" : "Share"} className={toolbar.action} icon={<CopyGlyph copied={copied} icon={<ShareIcon />} />} onClick={() => void copy()} size="sm" variant={variant}>
      <CopyLabel center copied={copied} done="Link copied">Share</CopyLabel>
    </KitButton>
    <CopyStatus copied={copied} />
  </>;
}

/** Your own card acts on itself; on someone else's, Follow takes Edit's place. */
function Actions({ preview, own, callsign, onEdit, onShare, onPreview }: Readonly<{
  onPreview?: () => void;
  preview?: boolean;
  own: boolean;
  callsign: string;
  onEdit: () => void;
  onShare: ShareAction;
}>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {own ? <div className={styles.phoneActions}>
        <ShareButton onShare={onShare} variant="text" />
        <KitPopover open={open} onOpenChange={setOpen}>
          <KitPopoverTrigger className={clsx(styles.more, toolbar.action)} aria-label="Profile actions"><DotsIcon /></KitPopoverTrigger>
          <KitPopoverPanel title="Profile actions">
            <div className={styles.moreActions}>
              <KitButton start icon={<PenIcon />} variant="text" onClick={() => { setOpen(false); onEdit(); }}>Edit profile</KitButton>
              {onPreview ? <KitButton start icon={<EyeIcon />} variant="text" onClick={() => { setOpen(false); onPreview(); }}>View as public</KitButton> : null}
              <CopyButton label="Copy profile link" onCopy={() => copyProfileLink(callsign)} size="md">Copy profile link</CopyButton>
            </div>
          </KitPopoverPanel>
        </KitPopover>
      </div> : null}
      {own
        ? <KitButton className={toolbar.action} aria-label="Edit profile" icon={<PenIcon />} onClick={onEdit} size="sm" variant="line">Edit</KitButton>
        : preview ? null : <ProfileFollow callsign={callsign} />}
      <ShareButton onShare={onShare} variant="line" />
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

/** Visitors see mutual follows; the owner sees none. */
function ActivityStatus({ own, profile }: Readonly<{ own: boolean; profile: ProfileScreenProfile }>) {
  return own ? null : <Mutuals callsign={profile.callsign} />;
}

function ProfileStats({ own, loading, preview, profile, onPreview }: Readonly<{
  own: boolean; loading: boolean; preview?: boolean; profile: ProfileScreenProfile; onPreview?: () => void;
}>) {
  return <>
    <ProfileConnectionCounts inline profile={profile} />
    {loading || preview ? null : <ActivityStatus own={own} profile={profile} />}
    {own && (loading || onPreview) ? <KitButton className={styles.desktopPreview} size="sm" variant="text" icon={<EyeIcon />} onClick={onPreview}>View as public</KitButton> : null}
  </>;
}

function Identity({ preview, onPreview, tool, loading, onEdit, onShare, own, profile }: Readonly<{
  preview?: boolean; onPreview?: () => void; tool: ReturnType<typeof useProfileTool>; loading: boolean; onEdit: () => void; onShare: ShareAction; own: boolean; profile: ProfileScreenProfile;
}>) {
  const warm = use(WarmAccountSettingsContext);
  const squatting = isUnverifiedAnsem(profile);
  const name = personName(profile);
  return (
      <ProfileIdentity
        actions={<Actions onPreview={onPreview} preview={preview} callsign={profile.callsign} onEdit={onEdit} onShare={onShare} own={own} />}
        avatar={<AvatarBall decorative name={name || profile.callsign} size="xl" src={profile.avatar_url} toneKey={profile.callsign} />}
        bio={profile.bio}
        doors={own ? <ProfileMenu callsign={profile.callsign} current={tool} onOpen={openProfileTool} warm={warm} /> : null}
        handle={profile.callsign}
        mark={profile.verified && !squatting ? <AccountCheck /> : null}
        name={loading ? name || "…" : name}
        stats={<ProfileStats own={own} loading={loading} preview={preview} profile={profile} onPreview={onPreview} />}
        tag={!loading && squatting ? <Tag>Unverified</Tag> : null}
        x={profile.x_handle ? <XLink handle={profile.x_handle} /> : null}
      />
  );
}

function holdingsFor(profile: ProfileScreenProfile, data: ProfileScreenData, pnl: Loadable<SocialPnl>): ProfileHoldings | null {
  if (data.own) return { kind: "own", portfolio: data.ownerPortfolio, pnl: data.walletPnl ?? pnl, callsign: profile.callsign };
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
  onShare: ShareAction;
  sheet?: ReactNode;
  loading?: boolean;
}>) {
  const { own } = data;
  const name = personName(profile);
  const tool = useProfileTool(own && !loading);
  const warm = use(WarmAccountSettingsContext);
  // `sheet` (the profile editor) arrives keyed by call sign too. Keys share this parent, so the
  // crew card carries its own prefix: a shared key left stale copies of the row on each tool switch.
  return (
    <ProfileBoard phoneMenu={own ? <ProfilePhoneMenu callsign={profile.callsign} current={tool} onOpen={openProfileTool} warm={warm} /> : null} busy={loading} coverUrl={tool ? null : profile.cover_url} identity={<Identity preview={data.preview} onPreview={data.onPreview} tool={tool} loading={loading} onEdit={onEdit} onShare={onShare} own={own} profile={profile} />} label={loading ? "Loading profile" : own ? "Your profile" : `${name}'s profile`}>
      {!loading && !tool ? <ProfileCrewCard key={`crew-card:${profile.callsign}`} callsign={profile.callsign} own={own} /> : null}
      {tool ? <ProfileTools tool={tool} nowMs={nowMs} callsign={profile.callsign} address={data.ownerPortfolio?.address} /> : null}
      <ProfileOverview profile={profile} data={data} nowMs={nowMs} loading={loading} concealed={!!tool} />
      {sheet}
    </ProfileBoard>
  );
}

function ProfileOverview({ profile, data, nowMs, loading, concealed }: Readonly<{
  profile: ProfileScreenProfile;
  data: ProfileScreenData;
  nowMs: number;
  loading: boolean;
  concealed: boolean;
}>) {
  const { own, hidden = false, pnl = { status: "none" } } = data;
  return (
  <PnlCardDialog value={props => <CardSheet {...props} avatar={profile.avatar_url} publicOnly={!own || !!data.preview} />}>
    <div hidden={concealed} className={styles.overview}>
      <ProfileRecordCard onClaim={openProfileTool} period={data.period} claimable={data.claimable ?? null} subcent={data.subcent} hidden={hidden} own={own} ownerCallsign={profile.callsign} pnl={pnl} retry={data.retryPnl} />
      {/* The owner's profile is their portfolio: History, Presales and Theses are pages in the profile menu, not tabs inside it. */}
      {own && !data.preview ? <OwnPortfolio holdings={loading ? null : holdingsFor(profile, data, pnl)} /> : <ProfileTabs
        callsign={profile.callsign}
        trades={{ pnl, hidden, avatar: profile.avatar_url }}
        preview={data.preview}
        holdings={holdingsFor(profile, data, pnl)}
        loading={loading}
        nowMs={nowMs}
        own={own}
      />}
    </div>
  </PnlCardDialog>
  );
}

/** The owner's portfolio, in place of the visitor's section tabs; its row holds while the session restores. */
function OwnPortfolio({ holdings }: Readonly<{ holdings: ProfileHoldings | null }>) {
  return holdings ? <HoldingsList holdings={holdings} /> : <ProfileListNote>Reading portfolio…</ProfileListNote>;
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

