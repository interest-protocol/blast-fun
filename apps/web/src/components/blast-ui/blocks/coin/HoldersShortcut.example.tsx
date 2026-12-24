import type { KitExample } from "../../kit/catalog/example.ts";
import { HoldersShortcutExample } from "./HoldersShortcut.example.client.tsx";

const examples: KitExample[] = [
  { id: "holders-shortcut", title: "Holder count that opens the Holders tab", frame: "both", render: () => <HoldersShortcutExample count="1,284" /> },
  {
    id: "holders-shortcut-header", title: "In the coin header's facts", frame: "both",
    render: () => <HoldersShortcutExample count="1,284" volume="$184K" />,
  },
];

export default examples;
