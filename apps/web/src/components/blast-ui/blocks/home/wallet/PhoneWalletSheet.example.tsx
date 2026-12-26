import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneWalletExample, PhoneWalletFullExample, PhoneWalletSmallExample } from "./example-wallet.tsx";

const examples: KitExample[] = [
  { id: "wallet-phone", title: "Phone wallet sheet: total, SUI and USDC, Deposit, Withdraw, Bridge", frame: "phone", height: 844, render: () => <PhoneWalletExample /> },
  { id: "wallet-phone-full", title: "Phone wallet sheet: ten coins, one with no price — the list scrolls, the sheet does not", frame: "phone", height: 844, render: () => <PhoneWalletFullExample /> },
  { id: "wallet-phone-small", title: "Phone wallet sheet: one coin — the sheet hugs it", frame: "phone", height: 844, render: () => <PhoneWalletSmallExample /> },
];

export default examples;
