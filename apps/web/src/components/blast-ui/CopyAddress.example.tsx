import type { KitExample } from "./kit/catalog/example.ts";
import { CopyAddress } from "./CopyAddress.tsx";

const wallet = "0x" + "ac".repeat(32);
const examples: KitExample[] = [
  { id: "copy-wallet", title: "Wallet address", frame: "both", render: () => <CopyAddress inline value={wallet} copyLabel="Copy wallet address" /> },
  { id: "copy-token", title: "Coin type", frame: "both", render: () => <CopyAddress value={wallet + "::blast::BLAST"} copyLabel="Copy coin type" /> },
];

export default examples;
