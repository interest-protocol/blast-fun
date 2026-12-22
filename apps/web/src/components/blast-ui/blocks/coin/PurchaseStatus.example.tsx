import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PurchaseStatus } from "./PurchaseStatus.tsx";

const examples: KitExample[] = [
  { id: "purchase-status", title: "Good to go", frame: "both", render: () => <PurchaseStatus status={{ tone: "ink", text: "Available." }} /> },
  { id: "purchase-status-fix", title: "Something for the buyer to fix", frame: "both", render: () => <PurchaseStatus status={{ tone: "warn", text: "This name is taken. Try another ending." }} /> },
  { id: "purchase-status-failed", title: "Failed, with its code", frame: "both", render: () => <PurchaseStatus status={{ tone: "down", text: "Not enough SUI in your Blast wallet. Code: promotion_cannot_pay." }} /> },
  { id: "purchase-status-paid", title: "Paid", frame: "both", render: () => <PurchaseStatus status={{ tone: "up", text: "Yours until 18 Dec 2027." }} /> },
];

export default examples;
