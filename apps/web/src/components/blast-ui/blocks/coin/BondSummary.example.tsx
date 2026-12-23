import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { BondSummary } from "./BondSummary.tsx";
import styles from "./bonding-coin.module.css";

const coin = { key: "one", coinType: "0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP", symbol: "ONE", iconUrl: null, round: true };
const amount = (value: string) => <span className={styles.amount}>{value}<CoinMark coin={coin} size={18} /><span>{coin.symbol}</span></span>;

function summary(percent: string, remaining: string | null, estimate: number | null = null) {
  return <div className={styles.page} data-coin-page="">
    <div className={styles.marketChart}>
      <div className={styles.progressCard}>
        <BondSummary percent={percent} tradeId={null} estimate={estimate} remaining={remaining === null ? null : amount(remaining)} target={amount("20,000,000")} />
      </div>
    </div>
  </div>;
}

const examples: KitExample[] = [
  { id: "coin-bond-remaining", title: "Long amount remaining", frame: "both", render: () => summary("38%", "12,404,208.27") },
  { id: "coin-bond-estimate", title: "Trade preview", frame: "both", render: () => summary("38%", "12,404,208.27", 41.25) },
  { id: "coin-bond-filled", title: "Filled", frame: "both", render: () => summary("100%", null) },
];

export default examples;
