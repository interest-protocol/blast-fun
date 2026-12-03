import type { KitExample } from "./catalog/example.ts";
import { DesktopRadRow } from "./example-rows.tsx";

const examples: KitExample[] = [
  {
    // Radial's copy control beside its symbol, in the desktop rich row.
    id: "copy-control-row",
    title: "Idle, desktop rich row",
    frame: "desktop",
    height: 80,
    render: () => <DesktopRadRow />,
  },
];

export default examples;
