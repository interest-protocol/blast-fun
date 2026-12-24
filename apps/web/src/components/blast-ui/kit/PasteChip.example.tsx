import type { KitExample } from "./catalog/example.ts";
import { AddressPasteExample, SearchPasteExample } from "./PasteChip.example.client.tsx";

const examples: KitExample[] = [
  {
    // An empty address field: Paste on its trailing edge. A tap reads the clipboard and fills the field.
    id: "paste-chip-address",
    title: "Empty address field",
    frame: "both",
    height: 96,
    render: () => <AddressPasteExample />,
  },
  {
    // The same field once it holds an address: the chip is gone and the field keeps its size.
    id: "paste-chip-filled",
    title: "Filled address field",
    frame: "both",
    height: 96,
    render: () => <AddressPasteExample initial={`0x5c3e${"0".repeat(56)}9e1a`} />,
  },
  {
    // The 40 px search field takes the 32 px chip.
    id: "paste-chip-search",
    title: "Empty search field",
    frame: "both",
    height: 96,
    render: () => <SearchPasteExample />,
  },
];

export default examples;
