import { LinkWalletPendingExample } from "./LinkWalletMenuItem.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "wallet-menu-link-pending", title: "Wallets menu while checking account ownership", frame: "both", height: 520,
    render: () => <LinkWalletPendingExample /> },
];

export default examples;
