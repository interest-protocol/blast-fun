import type { KitExample } from "../../kit/catalog/example.ts";
import { ReceiptSkeleton } from "./ReceiptSkeleton.tsx";

const examples: KitExample[] = [
  { id: "receipt-source-loading", title: "Wallet filters and receipts", frame: "both", height: 420,
    render: () => <ReceiptSkeleton pendingSource /> },
  { id: "receipt-rows-loading", title: "Receipts with the picker already visible", frame: "both", height: 380,
    render: () => <ReceiptSkeleton label="Checking swap receipts" /> },
];
export default examples;
