"use client";

import { lazy, use } from "react";
import clsx from "clsx";

import { personName } from "@blast/core/web/format.ts";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { HoverTip } from "#web/components/blast-ui/kit/HoverTip.tsx";
import hoverTipStyles from "#web/components/blast-ui/kit/HoverTip.module.css";
import { VERIFIED_CHECK_PATH } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Tag } from "#web/components/blast-ui/kit/Tag.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { CopyLabel, CopyStatus, useCopy } from "#web/components/blast-ui/CopyButton.tsx";
import { LockIcon, PencilIcon, PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { PnlCardDialog } from "#web/components/blast-ui/blocks/profile/pnl-card-dialog.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { ProfileBoard, ProfileIdentity, ProfileMenu, ProfilePhoneMenu } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileLinks } from "#web/components/blast-ui/blocks/profile/ProfileLinks.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import { EDIT_PROFILE_BUTTON, type ProfileEditField } from "#web/components/social/profile/edit-profile.ts";
import { ProfileCrewCard } from "#web/components/social/profile/ProfileCrewCard.tsx";
import { mutualsLine } from "#web/components/social/profile/profile-model.ts";
import { openProfileTool, useProfileTool } from "#web/components/social/profile/profile-tool.ts";
import type { ShareOutcome } from "#web/components/social/profile/share-profile.tsx";
import { useMutuals } from "#web/components/social/profile/use-profile-data.ts";
import { WarmAccountSettingsContext } from "#web/components/social/settings/use-account-settings-sync.ts";
import { ProfileConnectionCounts } from "./ProfileConnectionCounts.tsx";
import { ProfileFollow } from "./ProfileFollow.tsx";
import { ProfileTabs } from "./ProfileTabs.tsx";
import { ProfileTools } from "./ProfileTools.tsx";
import type { OwnPortfolio, ProfileRead } from "./use-profile-read.ts";
import type { ProfileWallets } from "./use-profile-wallets.ts";
import { WalletChoice } from "./WalletChoice.tsx";

/** A Share press: `sheet` offers the device's share sheet; the answer says whether the link was copied instead. */
export type ShareAction = (sheet: boolean) => ShareOutcome | Promise<ShareOutcome> | void;

/** Opens Edit profile, at one of its fields when the press was about that one. */
export type EditAction = (field?: ProfileEditField) => void;

const CardSheet = lazy(() => import("#web/components/social/profile/PnlCardSheet.tsx"));

export type ProfileScreenProfile = Omit<SocialProfile, "as_of">;

export type ProfileScreenData = Readonly<{
  /** The viewer owns this profile (browser only). */
  own: boolean;
  /** Your page as others see it. */
  preview?: boolean;
  /** Opens that view from your page, and leaves it from there. */
  onPreview?: () => void;
  wallets: ProfileWallets;
  /** The record and the holdings of the wallets shown. */
  read: ProfileRead;
  /** What is owed and not yet claimed, in dollars; null when nothing is owed or it cannot be read. */
  claimable?: string | null;
  subcent?: number;
  /** The header wallet, which can sell. */
  portfolio?: OwnPortfolio & Readonly<{ positionOwner?: string | null }>;
  hidden?: boolean;
}>;

/** What the page still waits for: the profile itself, or only who is reading it. */
type Loading = false | "profile" | "viewer";

/** Share: the phone's own share sheet, otherwise the link on the clipboard, confirmed in place. */
function ShareButton({ onShare }: Readonly<{ onShare: ShareAction }>) {
  const phone = usePhoneLayout();
  const { copied, copy } = useCopy(async () => await onShare(phone) === "copied", "Copying is blocked here. Copy the address from the bar.");
  return <>
    <KitButton aria-label={copied ? "Link copied" : "Share"} onClick={() => void copy()} size="sm">
      <CopyLabel center copied={copied} done="Copied">Share</CopyLabel>
    </KitButton>
    <CopyStatus copied={copied} />
  </>;
}

/** Your own page acts on itself; on someone else's, Follow leads. */
function Actions({ preview, own, callsign, onEdit, onShare, onPreview }: Readonly<{
  onPreview?: () => void;
  preview?: boolean;
  own: boolean;
  callsign: string;
  onEdit: EditAction;
  onShare: ShareAction;
}>) {
  return <>
    {own ? <KitButton aria-label="Edit profile" id={EDIT_PROFILE_BUTTON} onClick={() => onEdit()} size="sm">Edit</KitButton>
      : preview ? <KitButton data-main="" onClick={onPreview} size="sm">Exit preview</KitButton>
      : <ProfileFollow callsign={callsign} />}
    <ShareButton onShare={onShare} />
    {own ? <KitButton onClick={onPreview} size="sm" title="See your page as others do">Preview</KitButton> : null}
  </>;
}

const addLinks = (onEdit: EditAction) => <KitButton icon={<PlusIcon />} onClick={() => onEdit("links")} size="sm" variant="line">Add links</KitButton>;

/** Where else to find them. Yours offers the ones you can add until you add one, beside "Add a bio" while you have neither. */
function linksOf({ bio, x_handle, links }: ProfileScreenProfile, own: boolean, onEdit: EditAction) {
  const add = own && !links && !!bio;
  return x_handle || links || add ? <>
    <ProfileLinks links={links} x={x_handle} />
    {add ? addLinks(onEdit) : null}
  </> : null;
}

/** Who they and you both follow. */
function Mutuals({ callsign }: Readonly<{ callsign: string }>) {
  const result = useMutuals(callsign, false);
  return result.status === "ready" ? mutualsLine(result.value) : null;
}

/** Who they are, in their words. Yours is one press away until you write it, once we know you have none. */
function bioOf({ bio, links }: ProfileScreenProfile, own: boolean, loading: Loading, onEdit: EditAction) {
  if (bio) return bio;
  if (own && loading === "profile") return <SkeletonText>One or two short lines on what you buy, and why</SkeletonText>;
  return own ? <>
    <KitButton icon={<PencilIcon />} onClick={() => onEdit("bio")} size="sm" variant="line">Add a bio</KitButton>
    {links ? null : addLinks(onEdit)}
  </> : null;
}

function Identity({ data, tool, loading, onEdit, onShare, profile }: Readonly<{
  data: ProfileScreenData; tool: ReturnType<typeof useProfileTool>; loading: Loading; onEdit: EditAction; onShare: ShareAction; profile: ProfileScreenProfile;
}>) {
  const { own, preview, onPreview, wallets, hidden = false } = data;
  const { callsign } = profile;
  const warm = use(WarmAccountSettingsContext);
  const squatting = isUnverifiedAnsem(profile);
  const name = personName(profile);
  return <ProfileIdentity
    actions={<Actions onPreview={onPreview} preview={preview} callsign={callsign} onEdit={onEdit} onShare={onShare} own={own} />}
    avatar={<AvatarBall decorative name={name || callsign} size="xl" src={profile.avatar_url} toneKey={callsign} />}
    doors={own ? <ProfileMenu callsign={callsign} current={tool} onOpen={openProfileTool} warm={warm} /> : null}
    handle={callsign}
    links={linksOf(profile, own, onEdit)}
    mark={profile.verified && !squatting ? <AccountCheck /> : null}
    name={loading ? name || "…" : name}
    mutuals={loading || own || preview ? null : <Mutuals callsign={callsign} />}
    stats={<ProfileConnectionCounts inline profile={profile} />}
    tag={loading ? null : <>
      {squatting ? <Tag>Unverified</Tag> : null}
      <ProfileCrewCard callsign={callsign} own={own} />
    </>}
    bio={bioOf(profile, own, loading, onEdit)}
    wallets={<WalletChoice hidden={hidden} wallets={wallets} />}
  />;
}

/** What they made and what they hold, or that they keep it to themselves. */
function Overview({ data, loading, nowMs, profile }: Readonly<{ data: ProfileScreenData; loading: Loading; nowMs: number; profile: ProfileScreenProfile }>) {
  const { own, portfolio, read, wallets, hidden = false } = data;
  const { callsign } = profile;
  return <>
    {read.withheld ? <EmptyState compact framed icon={<LockIcon />} title={profile.private ? "This profile is private" : "PnL and trades are private"} /> : <ProfileRecordCard callsign={read.unlinked ? undefined : callsign} claimable={data.claimable} hidden={hidden} onClaim={openProfileTool}
      onLink={read.unlinked ? openProfileTool : undefined} period={read.period}
      pnl={read.pnl} retry={read.retry} subcent={data.subcent} wallet={wallets.selected || undefined} worth={read.worth} />}
    {read.withheld && profile.private ? null : <ProfileTabs key={callsign + (portfolio?.positionOwner ?? "")} callsign={callsign} hidden={hidden} loading={!!loading} nowMs={nowMs} own={own}
      portfolio={portfolio} read={read} wallets={wallets} />}
  </>;
}

/**
 * A profile, in the order a trader asks: how much they made, on what, and what they hold now.
 * Yours and anyone else's are one layout; a menu page of yours takes the place of the figures.
 */
export function ProfileScreen({ profile, data, nowMs, onEdit, onShare, loading = false }: Readonly<{
  profile: ProfileScreenProfile;
  data: ProfileScreenData;
  nowMs: number;
  onEdit: EditAction;
  onShare: ShareAction;
  loading?: Loading;
}>) {
  const { own, portfolio } = data;
  const { callsign } = profile;
  const tool = useProfileTool(own && !loading);
  const warm = use(WarmAccountSettingsContext);
  return <ProfileBoard
    busy={!!loading}
    coverUrl={profile.cover_url}
    identity={<Identity data={data} tool={tool} loading={loading} onEdit={onEdit} onShare={onShare} profile={profile} />}
    label={loading ? "Loading profile" : own ? "Your profile" : `${personName(profile)}'s profile`}
    phoneMenu={own ? <ProfilePhoneMenu callsign={callsign} current={tool} onOpen={openProfileTool} warm={warm} /> : null}
  >
    {tool ? <ProfileTools tool={tool} nowMs={nowMs} callsign={callsign} address={portfolio?.address} /> : null}
    <PnlCardDialog value={props => <CardSheet {...props} avatar={profile.avatar_url} publicOnly={!own || !!data.preview} />}>
      <div hidden={!!tool} className={styles.overview}>
        <Overview data={data} loading={loading} nowMs={nowMs} profile={profile} />
      </div>
    </PnlCardDialog>
  </ProfileBoard>;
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

