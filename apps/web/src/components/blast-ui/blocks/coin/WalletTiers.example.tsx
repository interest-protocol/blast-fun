import type { KitExample } from "../../kit/catalog/example.ts";
import { LinkedHolders } from "./LinkedHolders.tsx";
import { evidenceFixture, LINKED_UNITS } from "./linked-holders.example-data.ts";

const examples: KitExample[] = [
  { id: "wallet-tiers", title: "Wallet layers · shared first funder and unavailable balance", frame: "both",
    render: () => <LinkedHolders links={evidenceFixture({ groups: [[5, 8]] })} units={LINKED_UNITS} /> },
];

export default examples;
