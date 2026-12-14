import { AccountBalance } from "./AccountBalance.tsx";
import { BalanceRetry } from "./AccountBalance.example.client.tsx";
import type { PortfolioSummaryState } from "./portfolio.ts";

const wallet: PortfolioSummaryState = { status: "ready", summary: {
  total_usd: 155.2, today: null, wallet: { sui: { units: 45, usd: 132.3 }, usdc: { units: 22.9, usd: 22.9 } },
} };
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "account-balance-ready", title: "Wallet amounts", frame: "both", height: 420, render: () => <AccountBalance hidden={false} portfolio={wallet} /> },
  { id: "account-balance-hidden", title: "Amounts hidden", frame: "both", height: 420, render: () => <AccountBalance hidden portfolio={wallet} /> },
  { id: "account-balance-empty", title: "Empty wallet", frame: "both", height: 420, render: () => <AccountBalance size="sm" hidden={false} portfolio={{ status: "ready", summary: { total_usd: 0, today: null } }} /> },
  { id: "account-balance-unpriced", title: "Missing prices", frame: "both", height: 420, render: () => <AccountBalance hidden={false} portfolio={{ status: "ready", summary: { total_usd: null, unpriced_assets: true, today: null } }} /> },
  { id: "account-balance-switching", title: "Switching wallet", frame: "both", render: () => <AccountBalance hidden={false} portfolio={wallet} switchingWallet /> },
  { id: "account-balance-loading", title: "Loading wallet", frame: "both", height: 420, render: () => <AccountBalance hidden={false} portfolio={{ status: "loading" }} /> },
  { id: "account-balance-retry", title: "Unavailable, then retry", frame: "both", height: 420, render: () => <BalanceRetry /> },
];

export default examples;
