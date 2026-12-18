import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { PageHeader } from "../../PageHeader.tsx";
import { ExampleSheet } from "./CoinTerminal.example.client.tsx";
import { ChartCard, CoinTerminal, CoinTradePlacement } from "./CoinTerminal.tsx";
import { HeaderFacts } from "./HeaderFacts.tsx";
import styles from "./bonding-coin.module.css";

const DEV = "0x5e9f3c1a8b2d4e6f7a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0b17";
const COIN = "0x7a3c1e9b2d4f6a8c0e1b3d5f7a9c2e4b6d8f0a1c3e5b7d9f2a4c6e8b0d1f3a5c::qsui::QSUI";

/** The coin page's header band as the page draws it: the coin and its links left, the figures right. */
function CompactHeader({ figures }: Readonly<{ figures: "full" | "waiting" }>) {
  const waiting = figures === "waiting";
  return <div className={styles.page} data-coin-page="">
    <div className={styles.market}>
      <CoinTerminal foot={null} returns={{}} chart="Market cap" overview={null} activity={null}
        identity={<div className={styles.identity} data-coin-identity="">
          <span className={styles.heroMark}><CoinMark detail coin={{ key: COIN, coinType: COIN, iconUrl: null, symbol: "QSUI" }} size={55} /></span>
          <PageHeader title={<span className={styles.coinName}>Quantum Sui <small>$QSUI</small></span>} />
        </div>}
        metadata={<span className={styles.addresses}>
          <span className={styles.creator}><CopyAddress inline value={DEV} label="Dev" copyLabel="Copy creator wallet address" name="@maralin" /></span>
          <span className={styles.coinAddress}><CopyAddress inline value={COIN} label="Coin" copyLabel="Copy full coin address" /></span>
        </span>}
        price={<div className={styles.marketPriceRow}><div className={styles.marketPrice}>
          <div className={styles.quote}><span className={styles.quoteLabel} data-cap-label="">Market cap</span><strong>{waiting ? "—" : "$48.4K"}</strong></div>
          <span className={styles.capPrice}><span>Price </span><strong>{waiting ? "—" : "$0.0₄484"}</strong></span>
          <HeaderFacts facts={[
            { label: "24h volume", value: waiting ? undefined : "$8.1K" },
            { label: "Holders", value: waiting ? undefined : "686" },
            { label: "ATH", value: waiting ? null : "$61.2K" },
          ]} />
        </div></div>} />
    </div>
  </div>;
}

const examples: KitExample[] = [
  { id: "coin-price-chart", title: "Price history pending", frame: "both", render: () =>
    <ChartCard head="Market cap">Waiting for the first swap</ChartCard> },
  { id: "coin-terminal", title: "Listed coin with responsive trade ticket", frame: "both", render: () =>
    <div className={styles.layout}>
      <div className={styles.market}>
        <CoinTerminal identity="Quantum Sui" metadata="Graduated" price="$48.4K" chart="Market cap"
          overview="24h volume $8,140" activity="686 holders" foot={null} returns={{}} />
      </div>
      <CoinTradePlacement sheet={ExampleSheet} execution="Trade QSUI" symbol="QSUI" />
    </div> },
  { id: "coin-terminal-compact-header", title: "Coin page header: one band, figures beside the name (desktop); stacked when narrow", frame: "both",
    render: () => <CompactHeader figures="full" /> },
  { id: "coin-terminal-compact-header-waiting", title: "Coin page header while figures arrive: each keeps its place", frame: "both",
    render: () => <CompactHeader figures="waiting" /> },
];

export default examples;
