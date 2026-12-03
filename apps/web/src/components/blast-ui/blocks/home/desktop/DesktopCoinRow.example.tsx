import type { KitExample } from "../../../kit/catalog/example.ts";
import { EDGE_COINS, GRADUATED_LANE, GRADUATING_LANE, NEW_LANE } from "./example-coins.ts";
import { LiveRowExample, RowsExample } from "./example-home.tsx";

const examples: KitExample[] = [
  {
    // The New lane's first row on the board: Paper Moon, 24%, $0.0₅94, 3m, X, $9.4K, +6.0%.
    id: "desktop-coin-row-moon",
    title: "Rich row, New lane (board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={NEW_LANE.slice(0, 1)} lane="new" />,
  },
  {
    id: "desktop-coin-row-hot",
    title: "HOT and falling (Radial, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={NEW_LANE.slice(4, 5)} lane="new" />,
  },
  {
    id: "desktop-coin-row-verified",
    title: "Verified, three links (Ember, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={NEW_LANE.slice(5, 6)} lane="new" />,
  },
  {
    id: "desktop-coin-row-graduating",
    title: "Graduating at 99%, gold ring, no age (Snowball, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={GRADUATING_LANE.slice(0, 1)} lane="graduating" />,
  },
  {
    id: "desktop-coin-row-graduated",
    title: "Graduated line row with chart and chevron (RCLUB, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={GRADUATED_LANE.slice(0, 1)} lane="graduated" />,
  },
  {
    id: "desktop-coin-row-edges",
    title: "Unpriced, long name and ticker, flat, no links",
    frame: "desktop",
    height: 240,
    render: () => <RowsExample coins={EDGE_COINS} lane="new" />,
  },
  {
    id: "desktop-coin-row-buy-states",
    title: "Quick buy: busy, no amount set, not enough",
    frame: "desktop",
    height: 240,
    render: () => (
      <>
        <RowsExample busy="MOON" coins={NEW_LANE.slice(0, 1)} lane="new" />
        <RowsExample coins={NEW_LANE.slice(1, 2)} lane="new" quickBuy={{ amount: null, coin: "SUI", enough: false }} />
        <RowsExample coins={NEW_LANE.slice(2, 3)} lane="new" quickBuy={{ amount: "500", coin: "SUI", enough: false }} />
      </>
    ),
  },
  {
    id: "desktop-coin-row-live",
    title: "Live trades: bubble, shake, rolling digits (sample feed)",
    frame: "desktop",
    height: 90,
    render: () => <LiveRowExample coin={NEW_LANE[0]!} />,
  },
];

export default examples;
