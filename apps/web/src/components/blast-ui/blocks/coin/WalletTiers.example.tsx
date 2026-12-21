import type { KitExample } from "../../kit/catalog/example.ts";
import { TierExample } from "./WalletTiers.example.client.tsx";

const examples: KitExample[] = [
  { id: "wallet-tiers", title: "Wallet layers · shared first funder and unavailable balance", frame: "both",
    render: () => <TierExample /> },
];

export default examples;
