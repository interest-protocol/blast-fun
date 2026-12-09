import type { KitExample } from "../../../kit/catalog/example.ts";
import { HomeFrameExample } from "./example-bar.tsx";

// The corner is fixed to the frame's bottom-right, as it is on Home.
const examples: KitExample[] = [
  {
    id: "desktop-corner",
    title: "Corner: Sound, X, Telegram, Docs, Hotkeys and the live dot (a column under 1600 px)",
    frame: "desktop",
    height: 260,
    render: () => <HomeFrameExample cornerSound={{ on: true, volume: 70 }} />,
  },
  {
    id: "desktop-corner-sound-off",
    title: "Corner, sound off",
    frame: "desktop",
    height: 260,
    render: () => <HomeFrameExample cornerSound={{ on: false, volume: 70 }} />,
  },
];

export default examples;
