"use client";

import { lateLazy, partFailed } from "#web/components/blast-ui/late-code.tsx";
import { CardIcon } from "../../Icons.tsx";
import { Suspense, useState } from "react";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import toolbar from "../../kit/Toolbar.module.css";
import type { CardOwner } from "./card-session.ts";
import type { CardSale } from "./feed.ts";
import styles from "./Leaderboard.module.css";
import { KitWindow, KitWindowPopup, KitWindowTrigger } from "../../kit/KitWindow.tsx";

const TradeCard = lateLazy(() => import("./TradeCard.tsx").then(module => module.TradeCard), partFailed("The trade card"));

export function TradeCardButton({ p, t }: Readonly<{ p: CardOwner; t: CardSale }>) {
  const [cardOpen, setCardOpen] = useState(false);
  return (
    <KitWindow open={cardOpen} onOpenChange={setCardOpen}>
      <KitWindowTrigger
        render={
          <KitButton
            className={toolbar.action}
            aria-label={"Open " + t.symbol + " trade card"}
          />
        }
      >
        <CardIcon size={18} />
        Card
      </KitWindowTrigger>
      <KitWindowPopup className={styles.sharePopup} title="Trade card" wide>
        <Suspense fallback={
          <SkeletonRegion className={styles.tradeCard} label="Loading trade card">
            <SkeletonBox className={styles.formatSlot} />
            <div className={styles.artFit}><SkeletonBox className={styles.cardSlot} /></div>
            <SkeletonBox className={styles.downloadSlot} />
          </SkeletonRegion>
        }>
          <TradeCard p={p} t={t} />
        </Suspense>
      </KitWindowPopup>
    </KitWindow>
  );
}
