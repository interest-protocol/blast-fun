import type { KitExample } from "../../kit/catalog/example.ts";
import { LaunchFiltersExample } from "./LaunchFilterControls.example.client.tsx";

const examples: KitExample[] = [
  { id: "launch-filters", title: "All launches", frame: "both", render: () => <LaunchFiltersExample /> },
  { id: "launch-filters-held", title: "Positions", frame: "both", render: () => <LaunchFiltersExample held /> },
  { id: "launch-filters-followed", title: "Following", frame: "both", render: () => <LaunchFiltersExample followed /> },
  { id: "launch-filters-both", title: "Positions and Following", frame: "both", render: () => <LaunchFiltersExample held followed /> },
];

export default examples;
