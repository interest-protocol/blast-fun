import type { KitExample } from "../../kit/catalog/example.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { sampleWallet } from "../../example-coins.ts";
import { AllocationDonut, type AllocationPortion } from "./AllocationDonut.tsx";
import styles from "./bonding-coin.module.css";

const curve: AllocationPortion[] = [
  { key: "curve", label: "Bonding curve", tone: "public", bps: 7823, value: "78.23%" },
  { key: "pool", label: "Liquidity pool", tone: "pool", bps: 1927, value: "19.27%" },
  { key: "blast", label: "Blast", tone: "blast", bps: 250, value: "2.5%" },
];

// A recipient's label is its wallet with a copy action; the team copies its wallet under its role.
const wallet = (address: string, name = shortAddress(address)) => <CopyAddress inline value={address} name={name} copyLabel="Copy recipient address" />;

// A graduated presale with a team and three wallets: each recipient takes its own colour so no two read as one slice.
const presale: AllocationPortion[] = [
  { key: "buyers", label: "Presale buyers", tone: "public", bps: 4000, value: "40%" },
  { key: "pool", label: "Liquidity pool", tone: "pool", bps: 2500, value: "25%" },
  { key: "r1", label: wallet(sampleWallet(0x732a)), tone: "other", bps: 400, value: "4%" },
  { key: "team", label: wallet(sampleWallet(0x41c9), "Team"), tone: "other", bps: 500, value: "5%" },
  { key: "r3", label: wallet(sampleWallet(0x9a26)), tone: "other", bps: 1500, value: "15%" },
  { key: "r4", label: wallet(sampleWallet(0xd57a)), tone: "other", bps: 1000, value: "10%" },
  { key: "blast", label: "Blast", tone: "blast", bps: 100, value: "1%" },
];

const ring = (portions: AllocationPortion[]) => <div className={styles.page} data-coin-page="">
  <div className={styles.detailPanel} data-kind="supply">
    <p className={styles.splitTitle}>Initial allocation</p>
    <AllocationDonut label="Initial allocation" total="100%" portions={portions} />
  </div>
</div>;

const examples: KitExample[] = [
  { id: "coin-allocation-curve", title: "Curve coin", frame: "both", render: () => ring(curve) },
  { id: "coin-allocation-presale", title: "Graduated presale with team and wallets", frame: "both", render: () => ring(presale) },
];

export default examples;
