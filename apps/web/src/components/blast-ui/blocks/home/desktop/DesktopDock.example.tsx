import type { KitExample } from "../../../kit/catalog/example.ts";
import { DockExample } from "./example-bar.tsx";
import { DEFAULT_HOTKEYS } from "./hotkeys.ts";

const examples: KitExample[] = [
  {
    // The board's first frame: three coins and +4, 2 SUI a tap, paying with SUI, sound on.
    id: "desktop-dock",
    title: "Dock (board)",
    frame: "desktop",
    height: 80,
    render: () => <DockExample />,
  },
  {
    id: "desktop-dock-hotkeys",
    title: "Dock, Hotkeys open (press a key chip, then a key; Escape cancels)",
    frame: "desktop",
    height: 900,
    render: () => <DockExample open="hotkeys" />,
  },
  {
    id: "desktop-dock-hotkeys-changed",
    title: "Dock, Hotkeys changed (Swap on W swapped with Trending; Reset is on)",
    frame: "desktop",
    height: 900,
    render: () => (
      <DockExample keys={{ actions: { ...DEFAULT_HOTKEYS.actions, swap: "W" }, tabs: { ...DEFAULT_HOTKEYS.tabs, trending: "S" } }} open="hotkeys" />
    ),
  },
  {
    id: "desktop-dock-quick-buy",
    title: "Dock, Quick buy open",
    frame: "desktop",
    height: 420,
    render: () => <DockExample open="quick-buy" />,
  },
  {
    id: "desktop-dock-sound",
    title: "Dock, Sound open",
    frame: "desktop",
    height: 300,
    render: () => <DockExample open="sound" />,
  },
  {
    id: "desktop-dock-muted",
    title: "Dock, sound off",
    frame: "desktop",
    height: 80,
    render: () => <DockExample sound={{ on: false, volume: 70 }} />,
  },
  {
    id: "desktop-dock-live",
    title: "Dock, live moves (AUG changes every 2 s and flashes)",
    frame: "desktop",
    height: 80,
    render: () => <DockExample live />,
  },
  {
    id: "desktop-dock-few",
    title: "Dock, two coins and a down move (no +N)",
    frame: "desktop",
    height: 80,
    render: () => (
      <DockExample holdings={[
        { symbol: "AUG", tone: "warn", change: { text: "+42.6%", dir: "up" }, href: "#aug" },
        { symbol: "MOSS", tone: "violet", change: { text: "−8.4%", dir: "down" }, href: "#moss" },
      ]} />
    ),
  },
  {
    id: "desktop-dock-signed-out",
    title: "Dock, signed out (no coins; the pay switch names the coins)",
    frame: "desktop",
    height: 80,
    render: () => <DockExample signedOut />,
  },
];

export default examples;
