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
  {
    id: "portfolio-wallet-received",
    title: "Phone wallet money: coins somebody sent, a part of a holding or all of it",
    frame: "phone",
    height: 844,
    render: () => <PortfolioWalletExample wallet={{ total: "$3,717.00", today: null, balances: [
      { key: "SWARMNETWORK", symbol: "SWARMNETWORK", amount: "1,402.77 · 280.55 received", usd: "$3,402", gain: { pct: "−45.3%", dir: "down" } },
      { key: "JOEY", symbol: "JOEY", amount: "2,502 · 625 received", usd: "$240.00", gain: { pct: "+50.0%", dir: "up" } },
      { key: "STONE", symbol: "STONE", amount: "125", usd: "$75.00", note: "Received" },
    ] }} />,
  },
];

export default examples;
