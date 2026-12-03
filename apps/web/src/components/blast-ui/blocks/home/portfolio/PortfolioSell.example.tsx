import type { KitExample } from "../../../kit/catalog/example.ts";
import { PortfolioSheetExample } from "./example-portfolio.tsx";

const examples: KitExample[] = [
  {
    // The board after Sell on Stone Cut: the four presets, nothing picked yet.
    id: "portfolio-sell-open",
    title: "Portfolio sheet, Sell open on Stone Cut (pick 25, 50, 75 or 100%)",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample sell={{ symbol: "STONE", pct: null }} />,
  },
  {
    id: "portfolio-sell-picked",
    title: "Portfolio sheet, 50% of Stone Cut picked: the money line, then Sell $1,339",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample sell={{ symbol: "STONE", pct: 50 }} />,
  },
  {
    id: "portfolio-sell-busy",
    title: "Portfolio sheet, Stone Cut selling (busy in place)",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample busy sell={{ symbol: "STONE", pct: 50 }} />,
  },
];

export default examples;
