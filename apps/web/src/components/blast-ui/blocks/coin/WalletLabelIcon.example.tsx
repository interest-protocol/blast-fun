import type { KitExample } from "../../kit/catalog/example.ts";
import { WalletLabelIcon } from "./WalletLabelIcon.tsx";

const examples: KitExample[] = [
  { id: "coin-wallet-tags", title: "Wallet labels", frame: "both", render: () => <>
    <WalletLabelIcon label="deployer" />
    <WalletLabelIcon label="smart-money" />
    <WalletLabelIcon label="whale" />
    <WalletLabelIcon label="sniper" />
  </> },
];

export default examples;
