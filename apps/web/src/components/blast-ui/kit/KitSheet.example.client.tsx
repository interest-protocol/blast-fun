"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "./KitSheet.tsx";

// As on the board, a wallet sheet opens with focus on its main action.
const focusDone = () => document.querySelector<HTMLElement>("#ws-sheet .k-btn");

export function DepositSheetExample() {
  return (
    <KitSheet defaultOpen>
      <KitSheetPopup id="ws-sheet" initialFocus={focusDone}>
        <KitSheetHeader
          back
          closeLabel="Back to wallet"
          icon={
            <svg aria-hidden="true" fill="none" height="20" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="20">
              <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
            </svg>
          }
          title="Deposit"
        />
        <div className="k-actions">
          <KitSheetClose className={kitSlots.primaryAction}>
            <svg aria-hidden="true" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 24 24" width="18">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
            Done
          </KitSheetClose>
        </div>
      </KitSheetPopup>
    </KitSheet>
  );
}
