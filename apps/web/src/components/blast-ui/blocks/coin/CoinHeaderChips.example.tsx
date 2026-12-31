import type { KitExample } from "../../kit/catalog/example.ts";
import { sampleCoin } from "../../example-coins.ts";
import { CoinHeaderChips } from "./CoinHeaderChips.tsx";
import { CoinProjectLinks } from "./CoinMetadataRow.tsx";
import { CheckVerdict } from "./CheckVerdict.tsx";
import styles from "./bonding-coin.module.css";

const NOW = Date.UTC(2026, 11, 30);
const COIN = sampleCoin(0x7a3c, "QUARK");
const links = <CoinProjectLinks coinType={COIN} links={[{ label: "X", url: "https://x.com/meridianfx" }, { label: "Website", url: "https://www.meridian.finance/" }]} />;

const examples: KitExample[] = [
  { id: "coin-header-chips", title: "Age, venue and links", frame: "both",
    render: () => <div className={styles.headerChips}><CoinHeaderChips launchedMs={NOW - 768 * 86_400_000} now={NOW} venue="cetus" links={links} /></div> },
  { id: "coin-header-chips-checks", title: "The checks on their way", frame: "both",
    render: () => <div className={styles.headerChips}><CoinHeaderChips launchedMs={NOW - 3_600_000} now={NOW} links={links}><CheckVerdict inHeader verdict="pending" /></CoinHeaderChips></div> },
  { id: "coin-header-chips-ageless", title: "Nobody knows its age: a dash holds its place", frame: "both",
    render: () => <div className={styles.headerChips}><CoinHeaderChips launchedMs={null} now={NOW} venue="bluefin" links={links} /></div> },
];

export default examples;
