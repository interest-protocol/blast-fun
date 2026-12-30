import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinHeadline, CoinScrollHeader } from "./CoinScrollHeader.tsx";
import styles from "./bonding-coin.module.css";

const examples: KitExample[] = [
  { id: "coin-scroll-header", title: "A phone's small coin header, as it stands over the scrolled page or an open table", frame: "phone", height: 120,
    render: () => <div className={styles.page} data-coin-page="" data-coin-table="open">
      <CoinScrollHeader coin={{ key: "quark", iconUrl: null, symbol: "QUARK" }} phone>{(back) => <>
        <div>{back}</div>
        <CoinHeadline><strong>$4.65M</strong><span className={styles.priceChange} data-direction="up">+0.35% <span>24h</span></span></CoinHeadline>
      </>}</CoinScrollHeader>
    </div> },
];

export default examples;
