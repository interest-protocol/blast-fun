import type { KitExample } from "../../../kit/catalog/example.ts";
import { DOWN_DAY, PortfolioWalletExample } from "./example-portfolio.tsx";

const examples: KitExample[] = [
  {
    // The board's wallet sheet: the total with cents, today's move, SUI and USDC, then Portfolio.
    id: "portfolio-wallet",
    title: "Phone wallet money (board)",
    frame: "phone",
    height: 844,
    render: () => <PortfolioWalletExample />,
  },
  {
    id: "portfolio-wallet-unavailable",
    title: "Unknown portfolio value with funding actions",
    frame: "phone",
    height: 844,
    render: () => <PortfolioWalletExample wallet={{ total: null, today: null, balances: [] }} />,
  },
  {
    id: "portfolio-wallet-down",
    title: "Phone wallet money, a down day, no USDC and an unpriced coin",
    frame: "phone",
    height: 844,
    render: () => <PortfolioWalletExample wallet={DOWN_DAY} />,
  },
];

export default examples;
