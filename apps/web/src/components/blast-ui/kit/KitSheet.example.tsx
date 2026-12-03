import type { KitExample } from "./catalog/example.ts";
import { DepositSheetExample } from "./KitSheet.example.client.tsx";

const examples: KitExample[] = [
  {
    // The phone wallet's Deposit sheet, opened from the wallet sheet: back chevron, titled glyph, Done.
    id: "sheet-deposit",
    title: "Deposit sheet",
    frame: "phone",
    height: 844,
    render: () => <DepositSheetExample />,
  },
];

export default examples;
