import type { KitExample } from "./catalog/example.ts";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "./KitSheet.tsx";

const examples: KitExample[] = [
  {
    // The phone wallet's Deposit sheet, opened from the wallet sheet: back chevron, titled glyph, Done.
    id: "sheet-deposit",
    title: "Deposit sheet",
    frame: "phone",
    height: 844,
    render: () => (
      <KitSheet defaultOpen>
        <KitSheetPopup id="ws-sheet">
          <KitSheetHeader
            back
            closeLabel="Back to wallet"
            icon={
              <svg aria-hidden="true" fill="none" height="20" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="20">
                <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
              </svg>
            }
            title={<span className="sc-interp">Deposit</span>}
          />
          <div className="k-actions">
            <KitSheetClose className="k-btn pri xl">
              <svg aria-hidden="true" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 24 24" width="18">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
              Done
            </KitSheetClose>
          </div>
        </KitSheetPopup>
      </KitSheet>
    ),
  },
];

export default examples;
