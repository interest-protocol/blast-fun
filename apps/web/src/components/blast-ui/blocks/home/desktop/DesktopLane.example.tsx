import type { KitExample } from "../../../kit/catalog/example.ts";
import type { DesktopCoin } from "./coin.ts";
import { WORST_COINS } from "./DesktopCoinRow.example.tsx";
import { GRADUATED_LANE, GRADUATING_LANE, NEW_LANE } from "./example-coins.ts";
import { LaneExample } from "./example-lanes.tsx";

/** What an unpaginated lane looks like after a busy hour: 400 rows, the worst data repeating. */
const WORST_MANY: readonly DesktopCoin[] = Array.from({ length: 400 }, (_, n) => {
  const coin = WORST_COINS[n % WORST_COINS.length]!;
  return { ...coin, key: `${coin.key}-${n}`, href: `#${coin.key}-${n}` };
});

const examples: KitExample[] = [
  {
    // The board's New lane, top to bottom: Paper Moon to Tide, no filter on.
    id: "desktop-lane-new",
    title: "New lane (board)",
    frame: "desktop",
    height: 660,
    render: () => <LaneExample coins={NEW_LANE} lane="new" />,
  },
  {
    id: "desktop-lane-graduating",
    title: "Graduating lane, a coin just landed (title glows)",
    frame: "desktop",
    height: 260,
    render: () => <LaneExample arrival={1} coins={GRADUATING_LANE} lane="graduating" />,
  },
  {
    id: "desktop-lane-graduated",
    title: "Graduated lane, more loading",
    frame: "desktop",
    height: 240,
    render: () => <LaneExample coins={GRADUATED_LANE} lane="graduated" loading />,
  },
  {
    id: "desktop-lane-empty",
    title: "Empty lane",
    frame: "desktop",
    height: 120,
    render: () => <LaneExample coins={[]} lane="graduated" />,
  },
  {
    id: "desktop-lane-graduating-empty",
    title: "Empty Graduating lane",
    frame: "desktop",
    height: 220,
    render: () => <LaneExample coins={[]} lane="graduating" />,
  },
  {
    id: "desktop-lane-loading",
    title: "Lane loading its first rows",
    frame: "desktop",
    height: 120,
    render: () => <LaneExample coins={[]} lane="new" loading />,
  },
  {
    // The board's New lane with a $900K floor typed in: the dot, and the no-match line.
    id: "desktop-lane-no-match",
    title: "Filter on, nothing matches (board)",
    frame: "desktop",
    height: 120,
    render: () => <LaneExample coins={[]} initialFilter={{ mcMin: "900K" }} lane="new" />,
  },
  {
    // A filter on: the dot on the button, the popover open with Reset, and nothing matching.
    id: "desktop-lane-filter-on",
    title: "New lane filters on, none match",
    frame: "desktop",
    height: 640,
    render: () => <LaneExample coins={[]} initialFilter={{ age: 15, holders: 50, mcMin: "5K", verified: true }} lane="new" open />,
  },
  {
    id: "desktop-lane-graduating-filters",
    title: "Graduating lane filters open",
    frame: "desktop",
    height: 600,
    render: () => <LaneExample coins={GRADUATING_LANE} lane="graduating" open />,
  },
  {
    // What Home shows today: only the filters it can apply (no Volume 1h or Top 10 max yet).
    id: "desktop-lane-graduating-applied",
    title: "Graduating lane filters Home applies",
    frame: "desktop",
    height: 480,
    render: () => <LaneExample coins={GRADUATING_LANE} hidden={["volume1h", "top10Max"]} lane="graduating" open />,
  },
  {
    id: "desktop-lane-worst-one",
    title: "Worst case: a lane holding one row, with nothing read yet",
    frame: "desktop",
    height: 160,
    render: () => <LaneExample coins={WORST_COINS.slice(0, 1)} lane="new" />,
  },
  {
    id: "desktop-lane-worst-many",
    title: "Worst case: 400 rows in one lane, unpaginated",
    frame: "desktop",
    height: 900,
    render: () => <LaneExample coins={WORST_MANY} lane="new" />,
  },
  {
    id: "desktop-lane-pick",
    title: "New lane, its name puts another list here",
    frame: "desktop",
    height: 420,
    render: () => <LaneExample coins={NEW_LANE.slice(0, 4)} lane="new" pick={{ onPick: () => undefined, onReset: () => undefined }} />,
  },
];

export default examples;
