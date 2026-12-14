import type { KitExample } from "../../../kit/catalog/example.ts";
import { HomeFrameExample } from "./example-bar.tsx";

// The corner is fixed to the frame's bottom-right, as it is on Home.
const examples: KitExample[] = [
  {
    id: "desktop-corner",
    title: "Corner with Sound, X, Telegram, Docs, How Blast works and service status",
    frame: "desktop",
    height: 260,
    render: () => <HomeFrameExample corner="home" />,
  },
  {
    id: "desktop-corner-sound-off",
    title: "Corner, sound off",
    frame: "desktop",
    height: 260,
    render: () => <HomeFrameExample corner="page" />,
  },
];

export default examples;
