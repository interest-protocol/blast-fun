import type { KitExample } from "../../../kit/catalog/example.ts";
import { PortfolioSheetExample } from "../portfolio/example-portfolio.tsx";
import { DesktopHeader, DesktopMoneySkeleton } from "./DesktopHeader.tsx";
import { DesktopServedBalance, PortfolioTotal } from "./DesktopPortfolio.tsx";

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
    render: () => <PortfolioSheetExample initialPreset={{ pay: "SUI", amount: "0.01" }} unpriced />,
  },
  {
    id: "desktop-portfolio-long-preset",
    title: "Portfolio sheet with an exact fractional Quick Buy",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample initialPreset={{ pay: "USDC", amount: "999999999.999999" }} />,
  },
  {
    id: "desktop-portfolio-empty",
    title: "Portfolio sheet, no coins yet",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample coins="empty" />,
  },
  {
    id: "desktop-header-served-balance",
    title: "Balance that came with the page, account still loading",
    frame: "desktop",
    height: 64,
    render: () => (
      <DesktopHeader account={null} accountState="loading" buy={null}
        money={<DesktopMoneySkeleton switching={false} balance={<DesktopServedBalance header={{ value: "$252.50", today: { dir: "up", text: "+2%" } }} onOpen={() => {}} tokens={{ SUI: "42.5", USDC: "125" }} />} />} />
    ),
  },
  {
    // The board's: one line under it. A long total drops its cents, and an unpriced coin adds a star.
    id: "portfolio-total-stacked",
    title: "Total with its move under it",
    frame: "both",
    height: 240,
    render: () => (
      <>
        <PortfolioTotal portfolio={{ total: "$252.50", today: { dir: "up", amount: "2.0%" }, todayUsd: "$4.95" }} stacked />
        <PortfolioTotal portfolio={{ total: "$1,204,318.20", today: { dir: "down", amount: "12.4%" }, todayUsd: "$170,475", hasUnpricedAssets: true }} stacked />
        <PortfolioTotal portfolio={{ total: null, today: null }} stacked />
      </>
    ),
  },
];

export default examples;
