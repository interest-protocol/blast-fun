"use client";

import { ActivityTabs, walletSections } from "#web/app/(app)/(social)/crew/_profile/ActivityTabs.tsx";
import { TradesFrame } from "#web/app/(app)/(social)/crew/_profile/ProfileTrades.tsx";
import { ProfileBoard, ProfileIdentity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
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
      // Whose wallet it is, and the explorer the viewer chose, are not known yet.
      byline={<SkeletonText>Sui wallet</SkeletonText>}
      actions={["Copy", "Suiscan"].map(label => <KitButton className={toolbar.action} disabled key={label} size="lg" variant="line"><SkeletonText>{label}</SkeletonText></KitButton>)}
    />}>
      <div className={styles.overview}>
        <ProfileRecordCard hidden={false} period={month} pnl={loading} />
        <ActivityTabs label="Wallet sections" tabs={walletSections} section="trades" select={() => {}}><TradesFrame pending /></ActivityTabs>
      </div>
    </ProfileBoard>
  </>;
}
