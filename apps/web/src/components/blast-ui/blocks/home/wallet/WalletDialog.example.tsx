import type { KitExample } from "../../../kit/catalog/example.ts";
import { WalletDialogExample } from "./example-wallet.tsx";
import { ActiveWalletLine } from "./WalletDialog.tsx";

const examples: KitExample[] = [
  { id: "wallet-dialog-bridge", title: "Wallet dialog on Bridge (the Bridge panel mounts here)", frame: "desktop", height: 900, render: () => <WalletDialogExample tab="bridge" /> },
  { id: "wallet-active-line", title: "The wallet a panel is for: while it is read, then read, one height", frame: "desktop", height: 120, render: () => <><ActiveWalletLine wallet={null} /><ActiveWalletLine wallet={{ label: "Main", address: "0x0169a7e4b36f1d2c8e5a4f9b1c7d3e8a5b2c6d4e9f0a1b2c3d4e5f60718665" }} /></> },
];

export default examples;
