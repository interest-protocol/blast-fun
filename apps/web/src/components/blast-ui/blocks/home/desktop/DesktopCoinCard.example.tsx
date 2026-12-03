import type { KitExample } from "../../../kit/catalog/example.ts";
import { EDGE_COINS, NEW_GRID } from "./example-coins.ts";
import { GridExample } from "./example-home.tsx";

const examples: KitExample[] = [
  {
    // The board's grid view, New lane: Paper Moon to Tide, six across.
    id: "desktop-coin-card-grid",
    title: "Grid cards, New lane (board)",
    frame: "desktop",
    height: 560,
    render: () => <GridExample coins={NEW_GRID} />,
  },
  {
    // No price yet, a long name, no links and no creator; then the quick buy with no amount and with too little SUI.
    id: "desktop-coin-card-edges",
    title: "Cards: unpriced, long name, no links",
    frame: "desktop",
    height: 300,
    render: () => <GridExample coins={EDGE_COINS} label="Edge cases" />,
  },
  {
    id: "desktop-coin-card-no-amount",
    title: "Card quick buy before an amount is set",
    frame: "desktop",
    height: 300,
    render: () => <GridExample coins={NEW_GRID.slice(0, 2)} quickBuy={{ amount: null, coin: "SUI", enough: true }} />,
  },
  {
    id: "desktop-coin-card-short",
    title: "Card quick buy without enough SUI",
    frame: "desktop",
    height: 300,
    render: () => <GridExample coins={NEW_GRID.slice(2, 4)} quickBuy={{ amount: "2", coin: "SUI", enough: false }} />,
  },
];

export default examples;
