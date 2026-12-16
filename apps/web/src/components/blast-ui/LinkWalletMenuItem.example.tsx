import { LinkWalletMenuItem } from "./LinkWalletMenuItem.tsx";
import { WalletMenuFrame } from "./WalletMenuFrame.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "wallet-menu-link-pending", title: "Wallets menu while checking account ownership", frame: "both", height: 520,
    render: () => <WalletMenuFrame state="x-only" action={walletStyles => <LinkWalletMenuItem home={walletStyles} pending onLink={() => undefined} />} /> },
];

export default examples;
