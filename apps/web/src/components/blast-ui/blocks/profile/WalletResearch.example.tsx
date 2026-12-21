import type { KitExample } from "../../kit/catalog/example.ts";
import { ExampleWalletSummary } from "./WalletResearch.example.client.tsx";
import { WalletChart, WalletFiguresSkeleton, WalletResults } from "./WalletResearch.tsx";

const start = 1_800_000_000_000;
const daily = ["0.00", "1.00", null, "-3.00", "-2.00", "1.00", "2.00", "3.00"];
const totals = { total_usd: "3.00", realized_usd: "4.00", unrealized_usd: "-1.00" };
const pnl = {
  scope: "indexed_sale_coins", history_complete: true, totals,
  wallet_sync: { status: "ready", checkpoint: "12", as_of_ms: start + 7 * 86400000 },
  assets: [{ ...totals, presale_id: "0x" + "1".repeat(64), symbol: "KSTL", coin_type: "0xa::coin::KSTL",
    tracked_balance: "1000000", basis_usd: "10.00", icon_url: null }],
} as const;

const examples: KitExample[] = [
  { id: "wallet-summary-loading", title: "Loading wallet PnL", frame: "both", height: 180, render: () => <WalletFiguresSkeleton period="1m" label="Loading wallet PnL" /> },
  { id: "wallet-summary", title: "One week of Blast trades", frame: "both", height: 460,
    render: () => <ExampleWalletSummary period="1w" pnl={{ ...pnl, assets: [...pnl.assets] }} start={start} daily={daily} failed={false} hidden={false} /> },
  { id: "wallet-chart", title: "Missing daily price", frame: "both", height: 200,
    render: () => <WalletChart start={start} daily={daily} /> },
  { id: "wallet-results", title: "Results by coin", frame: "both", height: 210,
    render: () => <WalletResults pnl={{ ...pnl, assets: [...pnl.assets] }} cards={false} period="1w" /> },
];
export default examples;
