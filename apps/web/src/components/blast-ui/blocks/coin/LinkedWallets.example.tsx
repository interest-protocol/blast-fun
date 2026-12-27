import type { KitExample } from "../../kit/catalog/example.ts";
import { HoldersMapFrame, HoldersPastFrame, LinkedCheckFrame, LinkedOverlayFrame, LinksBodyFrame } from "./LinkedWallets.example.client.tsx";

const examples: KitExample[] = [
  { id: "linked-check-row", title: "Bundle row in Checks", frame: "both", render: () => <LinkedCheckFrame read="answered" /> },
  { id: "linked-check-row-none", title: "Checks row with none found", frame: "both", render: () => <LinkedCheckFrame read="none" /> },
  { id: "linked-check-row-loading", title: "Checks row while reading", frame: "both", render: () => <LinkedCheckFrame read="loading" /> },
  // A check that did not load is not shown (Jose's risk rules): these two draw nothing, on purpose.
  { id: "linked-check-row-failed", title: "Checks row after a failed read: no row", frame: "both", render: () => <LinkedCheckFrame read="failed" /> },
  { id: "linked-check-row-uncovered", title: "Checks row for a coin the engine does not cover: no row", frame: "both", render: () => <LinkedCheckFrame read="uncovered" /> },
  { id: "linked-wallets-overlay", title: "The map behind a button", frame: "both", render: () => <LinkedOverlayFrame /> },
  { id: "linked-wallets-body", title: "The map under a page's own tab", frame: "both", render: () => <LinksBodyFrame /> },
  { id: "holders-map-switch", title: "Holders tab on Map", frame: "both", render: () => <HoldersMapFrame /> },
  { id: "holders-map-days", title: "Holders tab on Map for a coin with past days", frame: "both", render: () => <HoldersPastFrame back={null} /> },
  { id: "holders-map-past", title: "Holders tab on Map on a past day", frame: "both", render: () => <HoldersPastFrame back={9} /> },
  { id: "holders-map-past-failed", title: "Holders tab on Map, a past day that couldn’t load", frame: "both", render: () => <HoldersPastFrame back={9} failed /> },
  { id: "holders-map-empty", title: "Holders tab on Map for a coin with no holders", frame: "both", render: () => <HoldersPastFrame back={null} read="empty" /> },
  { id: "holders-map-loading", title: "Holders tab on Map while reading", frame: "both", render: () => <HoldersMapFrame read="loading" /> },
  { id: "holders-map-uncovered", title: "Holders tab on Map for a coin the engine does not cover", frame: "both", render: () => <HoldersMapFrame read="uncovered" /> },
];

export default examples;
