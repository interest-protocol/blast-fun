"use client";

import { useContext } from "react";

import { AccountFace } from "./blocks/home/AccountFace";
import { HeaderProfilePreview } from "./header-profile-preview";
import { SkeletonBox } from "./Skeleton";
import styles from "./HeaderAccountSlots.module.css";

export function HeaderWalletSkeleton() {
  return <span aria-hidden="true" className={styles.wallet}><SkeletonBox className={styles.address} /></span>;
}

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
