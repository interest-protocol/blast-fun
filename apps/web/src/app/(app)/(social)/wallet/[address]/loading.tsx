"use client";

import { ActivityTabs, publicWalletPeriod } from "#web/app/(app)/(social)/crew/_profile/WalletView.tsx";
import { ProfileBoard, ProfileIdentity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { WalletSummary } from "#web/components/blast-ui/blocks/profile/WalletResearch.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { ReceiptSkeleton } from "#web/components/blast-ui/blocks/profile/ReceiptSkeleton.tsx";
import research from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { PendingStatus, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

export default function WalletLoading() {
  return <>
    <PageBack header />
    <PendingStatus label="Loading wallet activity" />
    <ProfileBoard busy label="Wallet" identity={<ProfileIdentity
      avatar={<AvatarBall decorative tone="neutral" name="" size="xl" />}
      name={<SkeletonText>0x0000…0000</SkeletonText>}
      byline={<span className={research.pendingByline}><SkeletonText>Copy address</SkeletonText></span>}
    />}>
      <div className={styles.overview}>
        <WalletSummary period={publicWalletPeriod} change={() => {}} hidden={false} failed={false} retry={() => {}} />
        <ActivityTabs section="trades" select={() => {}}>
          <ReceiptSkeleton pendingSource />
        </ActivityTabs>
      </div>
    </ProfileBoard>
  </>;
}
