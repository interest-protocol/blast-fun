import { ClaimsSection, WaitingAmounts } from "./ClaimsSection.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "claims-queued", title: "Waiting for delivery", frame: "both", render: () => <ClaimsSection title="Rewards" heading="rewards" fold={false}><WaitingAmounts queued="$48.75" manual={null} /></ClaimsSection> },
  { id: "claims-delivery", title: "Automatic and failed deliveries", frame: "both", render: () => <ClaimsSection title="Rewards" heading="rewards" fold={false}><WaitingAmounts queued="$7.30" manual="$1.60" /></ClaimsSection> },
  { id: "claims-folded", title: "Collapsed rewards", frame: "both", render: () => <ClaimsSection title="Rewards" count={1} fold><WaitingAmounts manual="$1.60" queued={null} /></ClaimsSection> },
];

export default examples;
