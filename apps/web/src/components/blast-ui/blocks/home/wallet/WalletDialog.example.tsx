import type { KitExample } from "../../../kit/catalog/example.ts";
import { sampleWallet } from "../../../example-coins.ts";
import { WalletDialogExample } from "./example-wallet.tsx";
import { ActiveWalletLine } from "./WalletDialog.tsx";

const examples: KitExample[] = [
  { id: "wallet-dialog-bridge", title: "Wallet dialog on Bridge (the Bridge panel mounts here)", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="bridge" /> },
  { id: "wallet-active-line", title: "The wallet a panel is for: while it is read, then read, one height", frame: "desktop", height: 120, render: () => <><ActiveWalletLine wallet={null} /><ActiveWalletLine wallet={{ label: "Main", address: sampleWallet(0x0169) }} /></> },
];

export default examples;
