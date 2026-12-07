import type { KitExample } from "../../../kit/catalog/example.ts";
import { PortfolioSheetExample } from "./example-portfolio.tsx";

const examples: KitExample[] = [
  {
    id: "portfolio-sell-busy",
    title: "Portfolio sheet, Stone Cut selling (busy in place)",
    frame: "desktop",
    height: 900,
    render: () => <PortfolioSheetExample busy />,
  },
];

export default examples;
