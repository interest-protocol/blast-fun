import type { KitExample } from "./catalog/example.ts";
import { MoreInfo } from "./MoreInfo.tsx";

const examples: KitExample[] = [
  { id: "more-info", title: "Words that open a note", frame: "both", height: 120, render: () => <p>Ranked by <MoreInfo note="Realized and unrealized profit across linked wallets, in USD." side="bottom">all-time profit</MoreInfo></p> },
];

export default examples;
