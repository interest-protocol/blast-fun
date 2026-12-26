import type { KitExample } from "../../kit/catalog/example.ts";
import { FilterNoteExample, MapToolsExample } from "./MapTools.example.client.tsx";

const examples: KitExample[] = [
  { id: "map-tools", title: "Map tools: find a wallet, filter, share", frame: "both", render: () => <MapToolsExample /> },
  { id: "map-tools-wallet", title: "Map tools with one wallet open: payments in or out", frame: "both", render: () => <MapToolsExample wallet /> },
  { id: "map-filter-note", title: "What a filter hides, with Reset", frame: "both", render: () => <FilterNoteExample /> },
];
export default examples;
