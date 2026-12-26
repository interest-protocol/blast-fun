import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneWalletFlowExample, WalletDialogExample } from "./example-wallet.tsx";

const examples: KitExample[] = [
  { id: "wallet-withdraw-list", title: "Wallet, Withdraw: your coins by value, as on the board", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="list" /> },
  { id: "wallet-withdraw-loading", title: "Wallet, Withdraw: coins loading", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="loading" /> },
  { id: "wallet-withdraw-empty", title: "Wallet, Withdraw: nothing to send yet, Deposit leads on", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="empty" /> },
  { id: "wallet-withdraw-none", title: "Wallet, Withdraw: no coin matches", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="none" /> },
  { id: "wallet-withdraw-form", title: "Wallet, Withdraw: SUI picked, nothing typed", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="form" /> },
  { id: "wallet-withdraw-ready", title: "Wallet, Withdraw: 2 SUI to a 0x address, ready", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="ready" /> },
  { id: "wallet-withdraw-name", title: "Wallet, Withdraw: to a name.sui, resolved", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="name" /> },
  { id: "wallet-withdraw-over", title: "Wallet, Withdraw: more than you hold", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="over" /> },
  { id: "wallet-withdraw-address", title: "Wallet, Withdraw: not an address", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="address" /> },
  { id: "wallet-withdraw-lookup", title: "Wallet, Withdraw: looking up a name.sui", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="lookup" /> },
  { id: "wallet-withdraw-checking", title: "Wallet, Withdraw: checking the account preference", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="checking" /> },
  { id: "wallet-withdraw-retry", title: "Wallet, Withdraw: retry the account preference", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="retry" /> },
  { id: "wallet-withdraw-counting", title: "Wallet, Withdraw: Undo enabled, sending in 3", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="counting" /> },
  { id: "wallet-withdraw-sending", title: "Wallet, Withdraw: with the wallet", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="sending" /> },
  { id: "wallet-withdraw-failed", title: "Wallet, Withdraw: signing refused", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="failed" /> },
  { id: "wallet-withdraw-done", title: "Wallet, Withdraw: Sent", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="withdraw" withdraw="done" /> },
  { id: "wallet-phone-withdraw", title: "Phone wallet, Withdraw flow sheet: your coins", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" /> },
  { id: "wallet-phone-withdraw-ready", title: "Phone wallet, Withdraw flow sheet: ready", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" withdraw="ready" /> },
  { id: "wallet-phone-withdraw-over", title: "Phone wallet, Withdraw flow sheet: more than you hold", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" withdraw="over" /> },
  { id: "wallet-phone-withdraw-sending", title: "Phone wallet, Withdraw flow sheet: sending immediately by default", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" withdraw="sending" /> },
  { id: "wallet-phone-withdraw-checking", title: "Wallet, Withdraw: checking the account preference", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" withdraw="checking" /> },
  { id: "wallet-phone-withdraw-retry", title: "Wallet, Withdraw: retry the account preference", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" withdraw="retry" /> },
  { id: "wallet-phone-withdraw-counting", title: "Phone wallet, Withdraw flow sheet: Undo enabled", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" withdraw="counting" /> },
  { id: "wallet-phone-withdraw-done", title: "Phone wallet, Withdraw flow sheet: Sent", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="withdraw" withdraw="done" /> },
];

export default examples;
