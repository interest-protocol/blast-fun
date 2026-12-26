"use client";

import { ArrowDownIcon, CheckIcon } from "../Icons.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { KitMenuSheet, KitMenuSheetPopup, KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "./KitSheet.tsx";
import { KitButton } from "./KitButton.tsx";
import { KitMenuItem } from "./KitPopover.tsx";
import { BlastMenuTrigger } from "../BlastMenu.tsx";

// As on the board, a wallet sheet opens with focus on its main action.
const focusDone = () => document.querySelector<HTMLElement>("#ws-sheet .k-btn");

export function DepositSheetExample() {
  return (
    <KitSheet defaultOpen>
      <KitSheetPopup id="ws-sheet" initialFocus={focusDone}>
        <KitSheetHeader
          back
          closeLabel="Back to wallet"
          icon={<ArrowDownIcon size={20} strokeWidth={2} />}
          title="Deposit"
        />
        <div className="k-actions">
          <KitSheetClose className={kitSlots.primaryAction}>
            <CheckIcon strokeWidth={2.2} />
            Done
          </KitSheetClose>
        </div>
      </KitSheetPopup>
    </KitSheet>
  );
}

export function MenuSheetExample() {
  return (
    <KitMenuSheet defaultOpen>
      <BlastMenuTrigger render={<KitButton>Menu</KitButton>} />
      <KitMenuSheetPopup aria-label="Example menu">
        <KitMenuItem>Leaderboard</KitMenuItem>
        <KitMenuItem>Settings</KitMenuItem>
      </KitMenuSheetPopup>
    </KitMenuSheet>
  );
}
