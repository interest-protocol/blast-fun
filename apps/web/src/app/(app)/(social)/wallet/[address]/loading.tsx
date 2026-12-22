"use client";

import { ActivityTabs } from "#web/app/(app)/(social)/crew/_profile/ActivityTabs.tsx";
import { TradesFrame } from "#web/app/(app)/(social)/crew/_profile/ProfileTrades.tsx";
import { ProfileBoard, ProfileIdentity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { PendingStatus, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

const loading = { status: "loading" as const };
const month = { range: "1m" as const, setRange: () => {}, result: loading, retry: () => {} };

export default function WalletLoading() {
  return <>
    <PageBack header />
    <PendingStatus label="Loading wallet activity" />
    <ProfileBoard busy label="Wallet" identity={<ProfileIdentity
      avatar={<AvatarBall decorative tone="neutral" name="" size="xl" />}
      name={<SkeletonText>0x0000…0000</SkeletonText>}
      byline={<span className={styles.pendingByline}><SkeletonText>Copy address</SkeletonText></span>}
    />}>
      <div className={styles.overview}>
        <ProfileRecordCard hidden={false} period={month} pnl={loading} wallet />
        <ActivityTabs section="trades" select={() => {}}><TradesFrame pending /></ActivityTabs>
      </div>
    </ProfileBoard>
  </>;
}
