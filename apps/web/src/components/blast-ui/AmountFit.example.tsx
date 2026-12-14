import type { KitExample } from "./kit/catalog/example.ts";
import { AmountFit } from "./AmountFit.tsx";

const examples: KitExample[] = [
  { id: "amount-normal", title: "Normal", frame: "both", render: () => (<AmountFit value="29.04 SUI">29.04 SUI</AmountFit>) },
  { id: "amount-large", title: "Large", frame: "both", render: () => (<AmountFit value="1,234,567,890.123456 SUI">1,234,567,890.123456 SUI</AmountFit>) },
];

export default examples;
