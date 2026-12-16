import type { KitExample } from "../../kit/catalog/example.ts";
import { ChartCard, CoinTerminal, CoinTradePlacement } from "./CoinTerminal.tsx";
import styles from "./bonding-coin.module.css";

const examples: KitExample[] = [
  { id: "coin-price-chart", title: "Price history pending", frame: "both", render: () =>
    <ChartCard head="Market cap">Waiting for the first swap</ChartCard> },
  { id: "coin-terminal", title: "Listed coin with responsive trade ticket", frame: "both", render: () =>
    <div className={styles.layout}>
      <div className={styles.market}>
        <CoinTerminal identity="Quantum Sui" metadata="Graduated" price="$48.4K" chart="Market cap"
          overview="24h volume $8,140" activity="686 holders" foot={null} returns={{}} />
      </div>
      <CoinTradePlacement execution="Trade QSUI" symbol="QSUI" />
    </div> },
];

export default examples;
