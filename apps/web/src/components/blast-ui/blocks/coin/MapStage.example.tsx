import type { KitExample } from "../../kit/catalog/example.ts";
import { MapWell } from "./MapStage.tsx";
import { MapStageExample } from "./MapStage.example.client.tsx";

const examples: KitExample[] = [
  { id: "map-stage", title: "Map surface: bubbles, their words, zoom and pan", frame: "both", render: () => <MapStageExample /> },
  { id: "map-well", title: "The empty well a map is drawn into", frame: "both", render: () => <MapWell shape={1.3} /> },
];
export default examples;
