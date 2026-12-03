import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneWalletFlowExample, WalletDialogExample } from "./example-wallet.tsx";

const examples: KitExample[] = [
  { id: "wallet-deposit", title: "Wallet, Deposit: QR, address and copy, as on the board", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="deposit" /> },
  { id: "wallet-phone-deposit", title: "Phone wallet, Deposit flow sheet", frame: "phone", height: 844, render: () => <PhoneWalletFlowExample tab="deposit" /> },
];

export default examples;
