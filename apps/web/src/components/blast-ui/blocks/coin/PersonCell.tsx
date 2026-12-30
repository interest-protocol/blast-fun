"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { AvatarBall, buyerTone } from "../../kit/AvatarBall.tsx";
import { SkeletonBox, SkeletonText } from "../../Skeleton.tsx";
import { holderAddress } from "./holder-address.ts";
import { TraderLink } from "./TraderLink.tsx";
import { ConceptCorner, type WalletConcept } from "./wallet-concepts.tsx";
import { tagNames, tagSentence } from "./wallet-tags.ts";
import styles from "./PersonCell.module.css";

export type Person = Readonly<{
  /** Their wallet, when the list knows it. */
  wallet: string | null;
  /** The Blast account behind it, when they show it. */
  profile: Readonly<{ callsign: string; avatarUrl: string | null }> | null;
  /** Another name to show: "You", or the wallet's own `.sui` name. */
  name?: string | null;
  tags?: readonly WalletConcept[];
  /** Why they carry the tags, with this trade's own figures where known. Left out: what each tag means. */
  tagged?: string;
}>;

/** What a list calls them: a chosen name, their callsign, or the short address. */
export function personName({ wallet, profile, name }: Person): string {
  return name ?? profile?.callsign ?? (wallet ? holderAddress(wallet) : "Unknown trader");
}

/**
 * Who a row is about: face, tags and name, the same three in every tab of a coin's table. Pressing them opens that
 * trader beside the chart. `whole`: the press covers the row it sits in, which has nothing else to open.
 */
export function PersonCell({ whole = false, children, ...person }: Person & Readonly<{ whole?: boolean; children?: ReactNode }>) {
  const { wallet, profile, tags = [], tagged = tagSentence(tags) } = person;
  const name = personName(person);
  return <TraderLink className={clsx(styles.person, whole && styles.whole)} address={wallet} name={name}
    href={profile ? profilePagePath(profile.callsign) : wallet && walletPagePath(wallet)}>
    <span className={styles.face} title={tagged || undefined}>
      <AvatarBall decorative name={profile?.callsign ?? wallet ?? "?"} src={profile?.avatarUrl} size="xs" empty={!profile && !wallet}
        tone={profile ? buyerTone(profile.callsign) : undefined} />
      <ConceptCorner concepts={tags} />
      {tagged && <span className="sr-only">{tagNames(tags)} </span>}
    </span>
    <span className={styles.name} title={profile ? "@" + profile.callsign : wallet ?? undefined}>{name}</span>
    {children}
  </TraderLink>;
}

/** Somebody on the way: the face and the name in their final places. */
export function PersonSkeleton() {
  return <span className={styles.person}>
    <span className={styles.face}><SkeletonBox className={styles.ball} round /></span>
    <span className={styles.name}><SkeletonText>0x615d…fffb</SkeletonText></span>
  </span>;
}
