import type { KitExample } from "../../../kit/catalog/example.ts";
import { DockExample } from "./example-bar.tsx";

// The corner is fixed to the frame's bottom-right; the dock example draws it with the dock, as Home does.
const examples: KitExample[] = [
  {
    id: "desktop-corner",
    title: "Corner: Sound, X, Telegram, Docs, Hotkeys and the live dot (a column under 1600 px)",
    frame: "desktop",
    height: 260,
    render: () => <DockExample />,
  },
  {
    id: "desktop-corner-sound-off",
    title: "Corner, sound off",
    frame: "desktop",
    height: 260,
    render: () => <DockExample sound={{ on: false, volume: 70 }} />,
  },
];

export default examples;
