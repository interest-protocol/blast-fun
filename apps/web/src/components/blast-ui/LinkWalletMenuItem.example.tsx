import { LinkWalletPendingExample, WalletRowsExample } from "./LinkWalletMenuItem.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";
import { WalletMenuFrame } from "./WalletMenuFrame.example.client.tsx";

const examples: KitExample[] = [
  { id: "wallet-menu-x-receive", title: "Wallets menu: copy the linked X address while the signer is unavailable", frame: "both", height: 520, render: () => <WalletRowsExample><WalletMenuFrame state="x-receive" /></WalletRowsExample> },
  { id: "wallet-menu-x-only", title: "Wallets menu: X only", frame: "both", height: 520, render: () => <WalletRowsExample><WalletMenuFrame state="x-only" /></WalletRowsExample> },
  { id: "wallet-menu-x-active", title: "Wallets menu: X active, Slush and Nightly linked", frame: "both", height: 520, render: () => <WalletRowsExample><WalletMenuFrame state="x-active" /></WalletRowsExample> },
  { id: "wallet-menu-slush-active", title: "Wallets menu: Slush active (Disconnect on its row)", frame: "both", height: 520, render: () => <WalletRowsExample><WalletMenuFrame state="slush-active" /></WalletRowsExample> },
  { id: "wallet-menu-switching", title: "Wallets menu: switching to Slush", frame: "both", height: 520, render: () => <WalletRowsExample><WalletMenuFrame state="switching" /></WalletRowsExample> },
  { id: "wallet-menu-wallet-only", title: "Wallets menu: Slush sign-in only", frame: "both", height: 520, render: () => <WalletRowsExample><WalletMenuFrame state="wallet-only" /></WalletRowsExample> },
  { id: "wallet-menu-long-name", title: "Wallets menu: a long SuiNS name on the active wallet", frame: "both", height: 520, render: () => <WalletRowsExample><WalletMenuFrame state="long-name" /></WalletRowsExample> },
  { id: "wallet-menu-link-pending", title: "Wallets menu while checking account ownership", frame: "both", height: 520,
    render: () => <LinkWalletPendingExample /> },
];

export default examples;
