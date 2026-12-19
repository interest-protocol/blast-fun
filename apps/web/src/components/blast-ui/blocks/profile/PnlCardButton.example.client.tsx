"use client";

import Image from "next/image";
import styles from "./Profile.module.css";
import type { ReactNode } from "react";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import { pnlCardDescription, pnlCardSvg, type PnlCard } from "./pnl-card.ts";
import { pnl } from "./example-pnl.ts";
import { PnlCardButton } from "./PnlCardButton.tsx";
import { PnlCardDialog } from "./pnl-card-dialog.ts";

function Preview({ card, onClose }: Readonly<{ card: PnlCard; onClose: () => void }>) {
  return <KitSheet defaultOpen onOpenChange={open => { if (!open) onClose(); }}>
    <KitSheetPopup>
      <KitSheetHeader title="Card preview" />
      <Image unoptimized width={1200} height={675} alt={pnlCardDescription(card)} className={styles.pnlCardPreview}
        src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(pnlCardSvg(card))} />
    </KitSheetPopup>
  </KitSheet>;
}

export function SampleDialog({ children }: Readonly<{ children: ReactNode }>) {
  return <PnlCardDialog value={props => <Preview {...props} />}>{children}</PnlCardDialog>;
}

export function ExampleButton({ coin, note }: Readonly<{ coin?: boolean; note?: string }>) {
  const asset = coin ? pnl.assets[1] : undefined;
  return <SampleDialog><PnlCardButton coin={coin} snapshot={() => ({
    callsign: "kai", asset, figures: asset ?? pnl.totals, period: "Since launch", note,
  })} /></SampleDialog>;
}
