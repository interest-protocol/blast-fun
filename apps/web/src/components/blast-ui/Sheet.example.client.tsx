"use client";

import type { ReactNode } from "react";
import { PriceUpdate } from "./LiveFigureCue.example.client.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "./kit/KitSheet.tsx";

function SheetButton({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <KitSheet>
      <KitSheetTrigger render={<KitButton />}>{label}</KitSheetTrigger>
      <KitSheetPopup>
        <KitSheetHeader title={label} />
        {children}
      </KitSheetPopup>
    </KitSheet>
  );
}

export function SheetStack() {
  return (
    <>
      <PriceUpdate />
      <SheetButton label="Activity">
        <SheetButton label="Price">
          <PriceUpdate />
        </SheetButton>
      </SheetButton>
    </>
  );
}
