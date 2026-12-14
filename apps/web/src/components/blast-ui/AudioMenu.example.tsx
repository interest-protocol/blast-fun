import { AudioMenu } from "./AudioMenu.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  {
    id: "audio-menu",
    title: "Background music",
    frame: "both",
    height: 360,
    render: () => <AudioMenu />,
  },
  {
    id: "audio-menu-dock",
    title: "Desktop dock with Sound shortcut",
    frame: "desktop",
    height: 360,
    render: () => <AudioMenu dock shortcut="M" />,
  },
];

export default examples;
