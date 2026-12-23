import type { KitExample } from "./catalog/example.ts";
import { TransactionFormExample, TransactionFormPlay } from "./TransactionForm.example.client.tsx";

const examples: KitExample[] = [
  { id: "form-one-input", title: "One input: Withdraw", frame: "both", height: 480, render: () => <TransactionFormExample story="one" /> },
  { id: "form-empty", title: "Two inputs, nothing typed", frame: "both", height: 620, render: () => <TransactionFormExample story="empty" /> },
  { id: "form-ready", title: "Two inputs, ready", frame: "both", height: 620, render: () => <TransactionFormExample story="ready" /> },
  { id: "form-blocked", title: "Blocked: under the minimum", frame: "both", height: 620, render: () => <TransactionFormExample story="blocked" /> },
  { id: "form-short", title: "Blocked: not enough SUI", frame: "both", height: 620, render: () => <TransactionFormExample story="short" /> },
  { id: "form-waiting", title: "Waiting for a price", frame: "both", height: 620, render: () => <TransactionFormExample story="waiting" /> },
  { id: "form-working", title: "Sent to the wallet", frame: "both", height: 620, render: () => <TransactionFormExample story="working" /> },
  { id: "form-error", title: "The press failed", frame: "both", height: 620, render: () => <TransactionFormExample story="error" /> },
  { id: "form-cancelled", title: "Cancelled in the wallet", frame: "both", height: 620, render: () => <TransactionFormExample story="cancelled" /> },
  { id: "form-long", title: "The longest text", frame: "both", height: 760, render: () => <TransactionFormExample story="long" /> },
  { id: "form-play", title: "Press it: from blocked to a failure and back", frame: "both", height: 760, render: () => <TransactionFormPlay /> },
  { id: "form-limit", title: "Limit buy", frame: "both", height: 680, render: () => <TransactionFormExample story="limit" /> },
  { id: "form-stop", title: "Limit sell with a stop loss", frame: "both", height: 700, render: () => <TransactionFormExample story="stop" /> },
  { id: "form-dca", title: "DCA buy", frame: "both", height: 580, render: () => <TransactionFormExample story="dca" /> },
  { id: "form-bridge", title: "Bridge", frame: "both", height: 580, render: () => <TransactionFormExample story="bridge" /> },
  { id: "form-presale", title: "Presale", frame: "both", height: 480, render: () => <TransactionFormExample story="presale" /> },
  { id: "form-boost", title: "Boost", frame: "both", height: 480, render: () => <TransactionFormExample story="boost" /> },
  { id: "form-launch", title: "Launch payment", frame: "both", height: 420, render: () => <TransactionFormExample story="launch" /> },
];

export default examples;
