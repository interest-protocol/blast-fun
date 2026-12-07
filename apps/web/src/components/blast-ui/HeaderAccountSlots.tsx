"use client";

import { createContext, useContext } from "react";

import { AccountFace } from "./blocks/home/AccountFace";
import { SkeletonBox } from "./Skeleton";
import styles from "./HeaderAccountSlots.module.css";

export function HeaderWalletSkeleton() {
  return <span aria-hidden="true" className={styles.wallet}><SkeletonBox className={styles.address} /></span>;
}

/** Request-verified or live profile photo. The preview never enables account actions. */
export const HeaderProfilePreview = createContext<string | null>(null);

export function HeaderPendingProfile() {
  const avatar = useContext(HeaderProfilePreview);
  return (
    <span aria-hidden="true" className={styles.preview}>
      <AccountFace size={36} src={avatar}>
        <SkeletonBox className={styles.avatar} round />
      </AccountFace>
    </span>
  );
}
