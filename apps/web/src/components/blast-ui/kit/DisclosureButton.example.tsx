import type { KitExample } from "./catalog/example.ts";
import { DisclosureButton } from "./DisclosureButton.tsx";

const examples: KitExample[] = [
  { id: "disclosure-expanded", title: "Expanded", frame: "both", render: () => (<DisclosureButton aria-expanded={true}>Advanced</DisclosureButton>) },
  { id: "disclosure-collapsed", title: "Collapsed", frame: "both", render: () => (<DisclosureButton aria-expanded={false}>Advanced</DisclosureButton>) },
];

export default examples;
