import type { KitExample } from "./catalog/example.ts";
import { DisclosureButton } from "./DisclosureButton.tsx";

const examples: KitExample[] = [
  { id: "disclosure-row", title: "Clickable row", frame: "both", render: () => <DisclosureButton data-row-disclosure="" variant="ghost" aria-expanded={false}>Trades</DisclosureButton> },
  { id: "disclosure-expanded", title: "Expanded", frame: "both", render: () => (<DisclosureButton aria-expanded={true}>Advanced</DisclosureButton>) },
  { id: "disclosure-collapsed", title: "Collapsed", frame: "both", render: () => (<DisclosureButton aria-expanded={false}>Advanced</DisclosureButton>) },
];

export default examples;
