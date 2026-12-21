"use client";

import { ActivityTabs, publicWalletPeriod } from "#web/app/(app)/(social)/crew/_profile/WalletView.tsx";
import { ProfileBoard, ProfileIdentity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { WalletSummary } from "#web/components/blast-ui/blocks/profile/WalletResearch.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { PendingStatus, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

export default function WalletLoading() {
  return <>
    <PageBack header />
    <PendingStatus label="Loading wallet activity" />
    <ProfileBoard busy label="Wallet" identity={<ProfileIdentity
      avatar={<AvatarBall decorative tone="neutral" name="" size="xl" />}
      name={<SkeletonText>0x0000…0000</SkeletonText>}
      byline={<SkeletonText>Copy address</SkeletonText>}
    />}>
      <div className={styles.overview}>
        <WalletSummary period={publicWalletPeriod} change={() => {}} hidden={false} failed={false} retry={() => {}} />
        <ActivityTabs section="trades" select={() => {}}>
          <SkeletonRows label="Loading trades" count={5} />
        </ActivityTabs>
      </div>
    </ProfileBoard>
  </>;
}
