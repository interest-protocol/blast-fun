import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { Disclosure } from "./Disclosure.tsx";

const examples: KitExample[] = [
  { id: "disclosure-summary", title: "Load on open", frame: "both", render: () => <Disclosure title="Token details">The creator can update the cover and links.</Disclosure> },
  { id: "disclosure-mounted", title: "Keep content mounted", frame: "both", render: () => <Disclosure title="Fee breakdown" keepMounted>Fees are split between the creator and the protocol.</Disclosure> },
];

export default examples;
