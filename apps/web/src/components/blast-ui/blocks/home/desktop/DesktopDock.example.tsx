import type { KitExample } from "../../../kit/catalog/example.ts";
import { DockExample } from "./example-bar.tsx";
import { DEFAULT_HOTKEYS } from "./hotkeys.ts";

const examples: KitExample[] = [
  {
    // The board's first frame: the total and today's change, 2 SUI a tap, paying with SUI, sound on.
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
    id: "desktop-dock-sound-switch",
    title: "Dock, sound with no volume to set (the button is the switch)",
    frame: "desktop",
    height: 80,
    render: () => <DockExample sound={{ on: true }} />,
  },
  {
    id: "desktop-dock-live",
    title: "Dock, live day (today's change moves every 2 s and flashes)",
    frame: "desktop",
    height: 80,
    render: () => <DockExample live />,
  },
  {
    // The board after P: the sheet rises from the dock, Close focused.
    id: "desktop-dock-portfolio",
    title: "Dock, portfolio sheet open (Sell and a one-tap Buy per coin)",
    frame: "desktop",
    height: 900,
    render: () => <DockExample sheet />,
  },
  {
    id: "desktop-dock-portfolio-one",
    title: "Dock, one coin, a down day",
    frame: "desktop",
    height: 900,
    render: () => (
      <DockExample held={[{ symbol: "DRIFT", name: "Drift", tone: "neutral", value: "$412.98", cost: "$449.38", gain: "$36.40", pct: "−8.1%", dir: "down", marketCap: "$29K" }]}
        sheet today={{ amount: "$36.40", dir: "down" }} total="$412.98" />
    ),
  },
  {
    id: "desktop-dock-signed-out",
    title: "Dock, signed out (no portfolio; the pay switch names the coins)",
    frame: "desktop",
    height: 80,
    render: () => <DockExample signedOut />,
  },
  {
    id: "desktop-dock-worst",
    title: "Worst case: a nine-figure portfolio with a nine-figure day",
    frame: "desktop",
    height: 420,
    render: () => <DockExample compactTotal="$1.28B" today={{ amount: "$999,999,999.99", dir: "down" }} total="$1,284,000,000.75" />,
  },
  {
    id: "desktop-dock-worst-no-day",
    title: "Worst case: no day read yet, and a zero portfolio",
    frame: "desktop",
    height: 420,
    render: () => <DockExample today={null} total="$0.00" />,
  },
];

export default examples;
