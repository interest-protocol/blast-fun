import type { KitExample } from "./catalog/example.ts";
import { CopyControl } from "./CopyControl.tsx";
import { DesktopRadRow } from "./example-rows.tsx";

const examples: KitExample[] = [
  { id: "copy-adjacent", title: "Avatar and coin tile sizes", frame: "both", render: () => <><CopyControl size="inline" aria-label="Copy inline" value="0x1" /><CopyControl size="avatar" aria-label="Copy wallet address" value="0x1" /><CopyControl size="tile" aria-label="Copy coin type" value="0x2::sui::SUI" /></> },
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
