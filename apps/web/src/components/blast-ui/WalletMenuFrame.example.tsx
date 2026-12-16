import { WalletMenuFrame } from "./WalletMenuFrame.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "wallet-menu-x-receive", title: "Wallets menu: copy the linked X address while the signer is unavailable", frame: "both", height: 520, render: () => <WalletMenuFrame state="x-receive" /> },
  { id: "wallet-menu-x-only", title: "Wallets menu: X only (press Wallets)", frame: "both", height: 520, render: () => <WalletMenuFrame state="x-only" /> },
  { id: "wallet-menu-x-active", title: "Wallets menu: X active, Slush and Nightly linked", frame: "both", height: 520, render: () => <WalletMenuFrame state="x-active" /> },
  { id: "wallet-menu-slush-active", title: "Wallets menu: Slush active (Disconnect on its row)", frame: "both", height: 520, render: () => <WalletMenuFrame state="slush-active" /> },
  { id: "wallet-menu-switching", title: "Wallets menu: switching to Slush", frame: "both", height: 520, render: () => <WalletMenuFrame state="switching" /> },
  { id: "wallet-menu-wallet-only", title: "Wallets menu: Slush sign-in only", frame: "both", height: 520, render: () => <WalletMenuFrame state="wallet-only" /> },
  { id: "wallet-menu-long-name", title: "Wallets menu: a long SuiNS name on the active wallet", frame: "both", height: 520, render: () => <WalletMenuFrame state="long-name" /> },
];

export default examples;
