import { ShellExample } from "./AppShell.example.client.tsx";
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
    title: "Desktop music toggle on the rail",
    frame: "desktop",
    height: 540,
    render: () => <ShellExample home />,
  },
];

export default examples;
