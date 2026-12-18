import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { ActiveWalletCard, type WalletHolding } from "./ActiveWalletCard.tsx";
import { ExampleOwnerWallet } from "./ActiveWalletCard.example.client.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { AssetResults } from "./AssetResults.tsx";
import { pnl } from "./example-pnl.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const ADDRESS = "0xce40" + "7".repeat(54) + "e147";
const actions = <>
  <KitButton className={toolbar.action} size="sm" variant="line">Withdraw</KitButton>
  <KitButton className={toolbar.action} size="sm">Deposit</KitButton>
  <AssetResults assets={pnl.assets} complete />
</>;
const holdings: WalletHolding[] = [
  { key: "sui", label: "SUI", amount: "1.2481\u00a0SUI", value: "$2.10" },
  { key: "usdc", label: "USDC", amount: "0.5\u00a0USDC", value: "$0.50" },
  { key: "coins", label: "Coins", value: "$1.22" },
];

const examples: KitExample[] = [
  { id: "active-wallet-card", title: "Active wallet: value, 24h move and holdings", frame: "both", height: 320,
    render: () => <ExampleOwnerWallet actions={actions} address={ADDRESS} holdings={holdings} today={{ text: "+$0.41 (11.0%)", tone: "up" }} value="$3.82" /> },
  // Was "a private account hides the portfolio": every account is public now (Jose, 2026-12-18), so this
  // state's coverage moves to the owner's other way of hiding: amounts hidden on this device.
  { id: "active-wallet-card-private", title: "Active wallet: amounts hidden on this device", frame: "both", height: 320,
    render: () => <ActiveWalletCard actions={actions} address={ADDRESS} hidden holdings={holdings.map(item => ({ ...item, amount: item.amount ? "••••" : item.amount, value: item.value ? "••••" : item.value }))} onHide={() => {}} value="••••" /> },
  { id: "active-wallet-card-unpriced", title: "Active wallet: a coin without a price", frame: "both", height: 320,
    render: () => <ActiveWalletCard actions={actions} address={ADDRESS} approx holdings={holdings} value="$3.82" /> },
  { id: "active-wallet-card-loading", title: "Active wallet: balances still reading", frame: "both", height: 240,
    render: () => <ActiveWalletCard actions={actions} address={ADDRESS} holdings={[]} value={null} /> },
];

export default examples;
