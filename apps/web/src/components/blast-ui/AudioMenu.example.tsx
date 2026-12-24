import { ShellExample } from "./AppShell.example.client.tsx";
import { AudioMenu, SoundGlyph } from "./AudioMenu.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  {
    id: "audio-menu",
    title: "Sound menu",
    frame: "both",
    height: 520,
    render: () => <AudioMenu />,
  },
  {
    id: "sound-glyph",
    title: "Sound button: off, on, and waiting for the first click",
    frame: "both",
    height: 120,
    render: () => <>
      <SoundGlyph state={{ on: false, waiting: false, label: "Sound off" }} />
      <SoundGlyph state={{ on: true, waiting: false, label: "Sound on" }} />
      <SoundGlyph state={{ on: false, waiting: true, label: "Sound starts with your next click" }} />
    </>,
  },
  {
    id: "audio-menu-dock",
    title: "Desktop Sound button on the rail",
    frame: "desktop",
    height: 540,
    render: () => <ShellExample home />,
  },
];

export default examples;
