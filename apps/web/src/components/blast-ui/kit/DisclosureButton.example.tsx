import type { KitExample } from "./catalog/example.ts";
import { DisclosureButton, DisclosureSummary } from "./DisclosureButton.tsx";

const examples: KitExample[] = [
  { id: "disclosure-row", title: "Clickable row", frame: "both", render: () => <DisclosureButton data-row-disclosure="" variant="ghost" aria-expanded={false}>Trades</DisclosureButton> },
  { id: "disclosure-expanded", title: "Expanded", frame: "both", render: () => (<DisclosureButton aria-expanded={true}>Advanced</DisclosureButton>) },
  { id: "disclosure-collapsed", title: "Collapsed", frame: "both", render: () => (<DisclosureButton aria-expanded={false}>Advanced</DisclosureButton>) },
  { id: "disclosure-native", title: "Opens a details element", frame: "both", render: () => <details><DisclosureSummary>Advanced</DisclosureSummary><p>Fees $1.20</p></details> },
];

export default examples;
