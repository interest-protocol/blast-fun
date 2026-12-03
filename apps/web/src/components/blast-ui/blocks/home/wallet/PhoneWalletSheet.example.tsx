import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneWalletExample } from "./example-wallet.tsx";

const examples: KitExample[] = [
  { id: "wallet-phone", title: "Phone wallet sheet: total, SUI and USDC, Deposit, Withdraw, Bridge", frame: "phone", height: 844, render: () => <PhoneWalletExample /> },
];

export default examples;
