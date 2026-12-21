import styles from "./bonding-coin.module.css";
import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ChecksLoading, CoinLoading, CoinScreenBoundary, TradeBoundary, TradeDockLoading, TradeLoading } from "./CoinLoading.tsx";

const examples: KitExample[] = [
  { id: "coin-opening", title: "Opening coin", frame: "both", render: () => <CoinScreenBoundary fallback={null}><CoinLoading /></CoinScreenBoundary> },
  { id: "listed-sale-opening", title: "Opening a listed presale", frame: "both", render: () => <CoinLoading phoneHistory={false} /> },
  { id: "coin-trade-opening", title: "Opening the trade ticket", frame: "both", render: () =>
    <div className={styles.page} data-coin-page="">
      <div className={styles.aside}><TradeBoundary><TradeLoading /></TradeBoundary></div>
      <TradeDockLoading checks />
    </div> },
  { id: "coin-checks-opening", title: "Checks on their way", frame: "both", render: () => <ChecksLoading /> },
];

export default examples;
