"use client";

import type { ReactNode } from "react";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import { pnlCardDescription, type PnlCard } from "#web/components/social/profile/pnl-card.ts";
import { pnl } from "./example-pnl.ts";
import { PnlCardButton, PnlCardDialog } from "./PnlCardButton.tsx";

function Preview({ card, onClose }: Readonly<{ card: PnlCard; onClose: () => void }>) {
  return <KitSheet defaultOpen onOpenChange={open => { if (!open) onClose(); }}>
    <KitSheetPopup>
      <KitSheetHeader title="Card preview" />
      <p>{pnlCardDescription(card)}</p>
    </KitSheetPopup>
  </KitSheet>;
}

export function SampleDialog({ children }: Readonly<{ children: ReactNode }>) {
  return <PnlCardDialog value={Preview}>{children}</PnlCardDialog>;
}

export function ExampleButton({ coin }: Readonly<{ coin?: boolean }>) {
  const asset = coin ? pnl.assets[1] : undefined;
  return <SampleDialog><PnlCardButton coin={coin} snapshot={() => ({
    callsign: "kai", asset, figures: asset ?? pnl.totals, period: "Since launch",
  })} /></SampleDialog>;
}
