import type { KitExample } from "../../kit/catalog/example.ts";
import { MapShareCardExample, MapShareExample } from "./MapShareCard.example.client.tsx";

const examples: KitExample[] = [
  { id: "map-share-card", title: "The picture of a crowded map", frame: "both", render: () => <MapShareCardExample show="whole" /> },
  { id: "map-share-card-group", title: "One group open: the rest dims", frame: "both", render: () => <MapShareCardExample show="group" /> },
  { id: "map-share-card-tie", title: "Another tie open: its wallets and lines", frame: "both", render: () => <MapShareCardExample show="tie" /> },
  { id: "map-share-card-reading", title: "No groups yet, while wallets are still read", frame: "both", render: () => <MapShareCardExample show="reading" /> },
  { id: "map-share-card-none", title: "No linked groups, a long ticker", frame: "both", render: () => <MapShareCardExample show="none" /> },
  { id: "map-share-open", title: "Share button", frame: "both", render: () => <MapShareExample /> },
];
export default examples;
