import type { KitExample } from "../../../kit/catalog/example.ts";
import { WalletDialogExample } from "./example-wallet.tsx";

const examples: KitExample[] = [
  { id: "wallet-dialog-bridge", title: "Wallet dialog on Bridge (the Bridge panel mounts here)", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="bridge" /> },
];

export default examples;
