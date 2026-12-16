import type { KitExample } from "../../../kit/catalog/example.ts";
import { PortfolioSheetExample } from "../portfolio/example-portfolio.tsx";

const examples: KitExample[] = [
  {
    id: "desktop-portfolio",
    title: "Portfolio sheet with Quick Sell",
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
    id: "desktop-portfolio-unpriced",
    title: "Portfolio sheet with an unpriced holding",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample initialSui="0.01" unpriced />,
  },
  {
    id: "desktop-portfolio-long-preset",
    title: "Portfolio sheet with an exact fractional Quick Buy",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample initialSui="123.123456789" />,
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
