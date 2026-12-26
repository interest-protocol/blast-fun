import type { KitExample } from "./kit/catalog/example.ts";
import { CopyAddress } from "./CopyAddress.tsx";
import styles from "./CopyAddress.example.module.css";

const wallet = "0x" + "ac".repeat(32);
const examples: KitExample[] = [
  { id: "copy-wallet", title: "Wallet address", frame: "both", render: () => <CopyAddress inline value={wallet} copyLabel="Copy wallet address" /> },
  { id: "copy-token", title: "Coin type", frame: "both", render: () => <CopyAddress value={wallet + "::blast::BLAST"} copyLabel="Copy coin type" /> },
  { id: "copy-name", title: "A wallet as a name, beside a plain name", frame: "both", height: 80, render: () => (
    <p className={styles.names}><span>Quasar</span><CopyAddress copyLabel="Copy wallet address" inline name="0xacac…acac" asName value={wallet} /></p>
  ) },
];

export default examples;
