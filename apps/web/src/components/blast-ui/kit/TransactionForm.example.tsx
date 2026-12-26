import { paymentAmounts } from "../blocks/launch/launch-values.tsx";
import type { KitExample } from "./catalog/example.ts";
import { FactRows, FormSetting } from "./TransactionForm.tsx";
import { FormSectionsExample, TransactionFormExample, TransactionFormPlay } from "./TransactionForm.example.client.tsx";

const { number } = paymentAmounts(null);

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
  { id: "form-bridge", title: "Bridge", frame: "both", height: 580, render: () => <TransactionFormExample story="bridge" /> },
  { id: "form-presale", title: "Presale", frame: "both", height: 480, render: () => <TransactionFormExample story="presale" /> },
  { id: "form-boost", title: "Boost", frame: "both", height: 480, render: () => <TransactionFormExample story="boost" /> },
  { id: "form-launch", title: "Launch payment", frame: "both", height: 420, render: () => <TransactionFormExample story="launch" /> },
  { id: "form-rows", title: "The rows alone, in a receipt", frame: "both", render: () => <FactRows rows={[{ label: "Sold", value: "971,400 JOEY" }, { label: "Price impact", value: "14.2%", tone: "down" }, { label: "Sent to", value: `0x${"5c3e9e1a".repeat(8)}`, wide: true }]} /> },
  { id: "payment-lines", title: "What a launch costs", frame: "both", render: () => <FactRows rows={[{ label: "Creation fee", value: number(1_000_000_000n) }, { label: "Gas reserve", value: number(100_000_000n) }, { label: "Required balance", value: number(1_100_000_000n), total: true }, { label: "Available", value: number(24_630_000_000n, 9, "SUI", true) }]} /> },
  { id: "payment-lines-presale", title: "What a presale costs, balance not read yet", frame: "both", render: () => <FactRows rows={[{ label: "Presale fee", value: number(10_000_000_000n), total: true }, { label: "Fee refund", value: "None" }, { label: "Available", value: null }]} /> },
  { id: "form-setting", title: "One setting", frame: "both", render: () => <FormSetting label="Max slippage">1%</FormSetting> },
  { id: "form-section", title: "Groups of settings: one opens at a time, and a closed one says what is wrong in it", frame: "both", height: 420, render: () => <FormSectionsExample /> },
];

export default examples;
