import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PurchaseActionExample } from "./PurchaseAction.example.client.tsx";

const examples: KitExample[] = [
  { id: "purchase-action", title: "Ready to pay", frame: "both", height: 96, render: () => <PurchaseActionExample /> },
  { id: "purchase-action-signed-out", title: "Signed out", frame: "both", height: 96, render: () => <PurchaseActionExample signedIn={false} /> },
  { id: "purchase-action-step", title: "Waiting for the wallet", frame: "both", height: 96, render: () => <PurchaseActionExample step="Approve in your wallet" /> },
  { id: "purchase-action-block", title: "Pay is off, and why", frame: "both", height: 96, render: () => <PurchaseActionExample block={{ reason: "Not enough SUI", tone: "wrong" }} /> },
  { id: "purchase-action-retry", title: "It failed", frame: "both", height: 96, render: () => <PurchaseActionExample press="retry" /> },
  { id: "purchase-action-check", title: "Paid, and the answer is not in yet", frame: "both", height: 96, render: () => <PurchaseActionExample press="check" /> },
  { id: "purchase-action-after", title: "Paid", frame: "both", height: 96, render: () => <PurchaseActionExample after="Done" /> },
];

export default examples;
