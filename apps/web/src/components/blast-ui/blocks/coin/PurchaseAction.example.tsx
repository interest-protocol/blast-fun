import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { SUI_PRICE } from "./CoinPrice.example.tsx";
import { PurchaseAction } from "./PurchaseAction.tsx";

const act = () => {};
const base = { price: SUI_PRICE, signedIn: true, press: "pay", step: "", after: null, onPress: act } as const;

const examples: KitExample[] = [
  { id: "purchase-action", title: "Ready to pay", frame: "both", height: 96, render: () => <PurchaseAction {...base} /> },
  { id: "purchase-action-signed-out", title: "Signed out", frame: "both", height: 96, render: () => <PurchaseAction {...base} signedIn={false} /> },
  { id: "purchase-action-step", title: "Waiting for the wallet", frame: "both", height: 96, render: () => <PurchaseAction {...base} step="Approve in your wallet" /> },
  { id: "purchase-action-block", title: "Pay is off, and why", frame: "both", height: 96, render: () => <PurchaseAction {...base} block={{ reason: "Not enough SUI", tone: "wrong", goTo: act }} /> },
  { id: "purchase-action-retry", title: "It failed", frame: "both", height: 96, render: () => <PurchaseAction {...base} press="retry" /> },
  { id: "purchase-action-check", title: "Paid, and the answer is not in yet", frame: "both", height: 96, render: () => <PurchaseAction {...base} press="check" /> },
  { id: "purchase-action-after", title: "Paid", frame: "both", height: 96, render: () => <PurchaseAction {...base} after="Done" /> },
];

export default examples;
