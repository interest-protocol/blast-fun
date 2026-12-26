import type { KitExample } from "./catalog/example.ts";
import { DisclosureButton, DisclosureSummary } from "./DisclosureButton.tsx";
import styles from "./DisclosureButton.example.module.css";

const examples: KitExample[] = [
  { id: "disclosure-row", title: "Clickable row", frame: "both", render: () => <DisclosureButton data-row-disclosure="" variant="ghost" aria-expanded={false}>Trades</DisclosureButton> },
  { id: "disclosure-expanded", title: "Expanded", frame: "both", render: () => (<DisclosureButton aria-expanded={true}>Advanced</DisclosureButton>) },
  { id: "disclosure-collapsed", title: "Collapsed", frame: "both", render: () => (<DisclosureButton aria-expanded={false}>Advanced</DisclosureButton>) },
  { id: "disclosure-field", title: "Pick a coin in a form", frame: "both", render: () => <DisclosureButton variant="field" aria-haspopup="dialog" aria-label="Select coin">Select coin</DisclosureButton> },
  { id: "disclosure-field-invalid", title: "No coin picked yet", frame: "both", render: () => <DisclosureButton variant="field" aria-haspopup="dialog" aria-invalid aria-label="Select coin">Select coin</DisclosureButton> },
  { id: "disclosure-native", title: "Opens a details element", frame: "both", render: () => <details><DisclosureSummary>Advanced</DisclosureSummary><p>Fees $1.20</p></details> },
  { id: "disclosure-card", title: "First row of a card", frame: "both", render: () => <div className={styles.card}><details><DisclosureSummary card>Trading</DisclosureSummary><p>Fees $1.20</p></details></div> },
];

export default examples;
