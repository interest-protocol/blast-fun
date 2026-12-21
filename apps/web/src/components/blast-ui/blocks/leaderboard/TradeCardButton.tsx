"use client";

import { lazy, Suspense, useState } from "react";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import toolbar from "../../kit/Toolbar.module.css";
import type { CardOwner } from "./card-session.ts";
import styles from "./Leaderboard.module.css";
import {
  KitDialog,
  KitDialogHeader,
  KitDialogPopup,
  KitDialogTrigger,
} from "#web/components/blast-ui/kit/KitDialog.tsx";
import {
  KitSheet,
  KitSheetHeader,
  KitSheetPopup,
} from "#web/components/blast-ui/kit/KitSheet.tsx";

const TradeCard = lazy(() => import("./TradeCard.tsx").then(module => ({ default: module.TradeCard })));

export function TradeCardButton({ p, t }: Readonly<{ p: CardOwner; t: SmartMoneyFill }>) {
  const mobile = usePhoneLayout();
  const Modal = mobile ? KitSheet : KitDialog;
  const [cardOpen, setCardOpen] = useState(false);
  const card = (
    <Suspense fallback={
      <SkeletonRegion className={styles.tradeCard} label="Loading trade card">
        <SkeletonBox className={styles.formatSlot} />
        <div className={styles.artFit}><SkeletonBox className={styles.cardSlot} /></div>
        <SkeletonBox className={styles.downloadSlot} />
      </SkeletonRegion>
    }>
      <TradeCard p={p} t={t} />
    </Suspense>
  );
  return (
    <Modal open={cardOpen} onOpenChange={setCardOpen}>
      <KitDialogTrigger
        render={
          <KitButton
            className={toolbar.action}
            aria-label={"Open " + t.symbol + " trade card"}
          />
        }
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="6" y="3" width="15" height="18" rx="3" />
          <path d="M3 7v12a3 3 0 0 0 3 3h11M9 15l3-4 3 2 3-4" />
        </svg>
        Card
      </KitDialogTrigger>
      {mobile ? (
        <KitSheetPopup className={styles.sharePopup}>
          <KitSheetHeader title="Trade card" />
          {card}
        </KitSheetPopup>
      ) : (
        <KitDialogPopup className={styles.sharePopup} wide>
          <KitDialogHeader title="Trade card" />
          {card}
        </KitDialogPopup>
      )}
    </Modal>
  );
}
