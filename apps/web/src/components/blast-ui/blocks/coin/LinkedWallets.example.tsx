import type { KitExample } from "../../kit/catalog/example.ts";
import { HoldersMapFrame, LinkedCheckFrame, LinkedOverlayFrame } from "./LinkedWallets.example.client.tsx";

const examples: KitExample[] = [
  { id: "linked-check-row", title: "Bundle row in Checks", frame: "both", render: () => <LinkedCheckFrame read="answered" /> },
  { id: "linked-check-row-none", title: "Checks row with none found", frame: "both", render: () => <LinkedCheckFrame read="none" /> },
  { id: "linked-check-row-loading", title: "Checks row while reading", frame: "both", render: () => <LinkedCheckFrame read="loading" /> },
  { id: "linked-check-row-failed", title: "Checks row after a failed read", frame: "both", render: () => <LinkedCheckFrame read="failed" /> },
  { id: "linked-check-row-uncovered", title: "Checks row for a coin the engine does not cover", frame: "both", render: () => <LinkedCheckFrame read="uncovered" /> },
  { id: "linked-wallets-overlay", title: "The map behind a button", frame: "both", render: () => <LinkedOverlayFrame /> },
  { id: "holders-map-switch", title: "Holders tab on Map", frame: "both", render: () => <HoldersMapFrame /> },
  { id: "holders-map-loading", title: "Holders tab on Map while reading", frame: "both", render: () => <HoldersMapFrame read="loading" /> },
  { id: "holders-map-uncovered", title: "Holders tab on Map for a coin the engine does not cover", frame: "both", render: () => <HoldersMapFrame read="uncovered" /> },
];

export default examples;
