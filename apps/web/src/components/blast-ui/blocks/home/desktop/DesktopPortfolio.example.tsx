import type { KitExample } from "../../../kit/catalog/example.ts";
import { PortfolioSheetExample } from "../portfolio/example-portfolio.tsx";

const examples: KitExample[] = [
  {
    // Every control works: Sell opens a row, a preset fills the line, "Sell $X" goes busy then closes it.
    id: "desktop-portfolio",
    title: "Portfolio sheet (Sell, presets and Sell $X work)",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample />,
  },
  {
    id: "desktop-portfolio-loading",
    title: "Portfolio sheet, coins loading (stand-in rows at the rows' height)",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample coins="loading" />,
  },
  {
    // Some of what you hold has no price, so the total is a subtotal: " · Partial" on the dock and in the sheet.
    id: "desktop-portfolio-partial",
    title: "Portfolio sheet, a partial total (an unpriced holding)",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample partial />,
  },
  {
    id: "desktop-portfolio-empty",
    title: "Portfolio sheet, no coins yet",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample coins="empty" />,
  },
];

export default examples;
