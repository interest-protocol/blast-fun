import type { KitExample } from "../../kit/catalog/example.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { sampleWallet } from "../../example-coins.ts";
import { AllocationDonut, type AllocationPortion } from "./AllocationDonut.tsx";
import styles from "./bonding-coin.module.css";

const curve: AllocationPortion[] = [
  { key: "curve", name: "Curve", label: "Bonding curve", tone: "public", bps: 7823 },
  { key: "pool", name: "Pool", label: "Liquidity pool", tone: "pool", bps: 1927 },
  { key: "blast", name: "Blast", tone: "blast", bps: 250 },
];

// A recipient's label is its wallet with a copy action; the team copies its wallet under its role.
const wallet = (key: string, address: string, bps: number, name = shortAddress(address)): AllocationPortion => ({
  key, name, tone: "other", bps, label: <CopyAddress inline value={address} name={name} copyLabel="Copy recipient address" />,
});

// A graduated presale with a team and three wallets: each recipient takes its own colour so no two read as one slice.
const presale: AllocationPortion[] = [
  { key: "buyers", name: "Buyers", label: "Presale buyers", tone: "public", bps: 4000 },
  { key: "pool", name: "Pool", label: "Liquidity pool", tone: "pool", bps: 2500 },
  wallet("r1", sampleWallet(0x732a), 400),
  wallet("team", sampleWallet(0x41c9), 500, "Team"),
  wallet("r3", sampleWallet(0x9a26), 1500),
  wallet("r4", sampleWallet(0xd57a), 1000),
  { key: "blast", name: "Blast", tone: "blast", bps: 100 },
];

const ring = (portions: AllocationPortion[]) => <div className={styles.page} data-coin-page="">
  <div className={styles.detailPanel} data-kind="supply">
    <p className={styles.splitTitle}>Initial allocation</p>
    <div className={styles.breakdown}><AllocationDonut label="Initial allocation" portions={portions} /></div>
  </div>
</div>;

// As it is typed: the shares do not make 100% yet, and a part at zero keeps its line.
const typing: AllocationPortion[] = [
  { key: "creator", name: "Creator", tone: "other", bps: 4500 },
  { key: "holders", name: "Holders", tone: "public", bps: 3000 },
  { key: "lp", name: "Auto LP", tone: "pool", bps: 1000 },
  { key: "burn", name: "Burn", tone: "other", bps: 0 },
];

const examples: KitExample[] = [
  { id: "coin-allocation-curve", title: "Curve coin", frame: "both", render: () => ring(curve) },
  { id: "coin-allocation-presale", title: "Graduated presale with team and wallets", frame: "both", render: () => ring(presale) },
  { id: "allocation-typing", title: "While the shares are typed", frame: "both", render: () => <AllocationDonut label="Pool fee split" portions={typing} /> },
];

export default examples;
