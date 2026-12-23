import type { KitExample } from "../../kit/catalog/example.ts";
import { paymentAmounts } from "./launch-values.tsx";
import { PaymentLine, PaymentLines } from "./PaymentLines.tsx";

const { number } = paymentAmounts(null);

const examples: KitExample[] = [
  {
    id: "payment-lines", title: "Coin launch", frame: "both",
    render: () => (
      <PaymentLines aria-label="Launch payment">
        <PaymentLine label="Creation fee">{number(1_000_000_000n)}</PaymentLine>
        <PaymentLine label="Gas reserve">{number(100_000_000n)}</PaymentLine>
        <PaymentLine label="Required balance" total>{number(1_100_000_000n)}</PaymentLine>
        <PaymentLine label="Available balance">{number(24_630_000_000n, 9, "SUI", true)}</PaymentLine>
      </PaymentLines>
    ),
  },
  {
    id: "payment-lines-presale", title: "Presale, balance not read yet", frame: "both",
    render: () => (
      <PaymentLines aria-label="Presale payment">
        <PaymentLine label="Network fees">Paid by Blast</PaymentLine>
        <PaymentLine label="Presale fee" total>{number(10_000_000_000n)}</PaymentLine>
        <PaymentLine label="Available balance">{number(null)}</PaymentLine>
      </PaymentLines>
    ),
  },
];

export default examples;
