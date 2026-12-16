"use client";

import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import type { CoinSheetProps } from "./CoinTerminal.tsx";

export function ExampleSheet({ open, onClose, title, children }: CoinSheetProps) {
  return <KitSheet open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <KitSheetPopup><KitSheetHeader title={title} />{children}</KitSheetPopup>
  </KitSheet>;
}
