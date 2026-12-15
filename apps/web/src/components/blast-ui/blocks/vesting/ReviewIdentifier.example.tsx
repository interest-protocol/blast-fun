import { ReviewIdentifier } from "./ReviewIdentifier.tsx";
import { row } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-review-identifier", title: "Recipient wallet", frame: "both", render: () => <ReviewIdentifier label="Recipient" value={row.beneficiary} /> },
];
export default examples;
