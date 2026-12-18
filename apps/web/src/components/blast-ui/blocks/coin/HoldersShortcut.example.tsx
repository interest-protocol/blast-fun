import type { KitExample } from "../../kit/catalog/example.ts";
import { HeaderFacts } from "./HeaderFacts.tsx";
import { HoldersShortcut } from "./HoldersShortcut.tsx";

const examples: KitExample[] = [
  { id: "holders-shortcut", title: "Holder count that opens the Holders tab", frame: "both", render: () => <HoldersShortcut count="1,284" /> },
  {
    id: "holders-shortcut-header", title: "In the coin header's facts", frame: "both",
    render: () => <HeaderFacts facts={[{ label: "24h volume", value: "$184K" }, { label: "Holders", value: <HoldersShortcut count="1,284" /> }]} />,
  },
];

export default examples;
