import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { PageHeader } from "../../PageHeader.tsx";
import { CoinProjectLinks } from "./CoinMetadataRow.tsx";
import { ExampleSheet } from "./CoinTerminal.example.client.tsx";
import { ChartCard, CoinTerminal, CoinTradePlacement } from "./CoinTerminal.tsx";
import { CheckVerdictFrame } from "./CheckVerdict.example.client.tsx";
import { HeaderFacts } from "./HeaderFacts.tsx";
import styles from "./bonding-coin.module.css";

const DEV = "0x5e9f3c1a8b2d4e6f7a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0b17";
const COIN = "0x7a3c1e9b2d4f6a8c0e1b3d5f7a9c2e4b6d8f0a1c3e5b7d9f2a4c6e8b0d1f3a5c::qsui::QSUI";

type HeaderCase = "bonding" | "graduated" | "waiting";

/**
 * The coin page's header band with the parts the page passes (`MarketPriceRow` in the screen layer
 * draws the same markup): the cap label with its explanation, the day's move beside it, a stage badge and
 * links on a graduated coin, and the six figures a graduated coin carries.
 */
function CompactHeader({ coin }: Readonly<{ coin: HeaderCase }>) {
  const waiting = coin === "waiting";
  const graduated = coin === "graduated";
  return <div className={styles.page} data-coin-page="">
    <div className={styles.market}>
      <CoinTerminal foot={null} returns={{}} chart="Market cap" overview={null} activity={null}
        identity={<div className={styles.identity} data-coin-identity="">
          <span className={styles.heroMark}><CoinMark detail coin={{ key: COIN, coinType: COIN, iconUrl: null, symbol: "QSUI" }} size={55} /></span>
          <PageHeader title={<span className={styles.coinName}>Quantum Sui <small>$QSUI</small></span>} />
        </div>}
        metadata={<>
          {graduated && <span className={styles.stage}>Graduated</span>}
          <span className={styles.addresses}>
            <span className={styles.coinAddress}><CopyAddress inline value={COIN} label="Coin" copyLabel="Copy full coin address" /></span>
            <span className={styles.creator}><CopyAddress inline value={DEV} label="Creator" copyLabel="Copy creator wallet address" name="@maralin" /></span>
          </span>
          {graduated && <CoinProjectLinks links={["Website", "X", "Telegram"].map(label => ({ label, url: "https://example.com/" + label.toLowerCase() }))} />}
        </>}
        price={<div className={styles.marketPriceRow}><div className={styles.marketPrice}>
          <div className={styles.quote}>
            <div className={styles.quoteLead}>
              <span className={styles.quoteLabel} data-cap-label="">Market cap</span>
              <strong>{waiting ? "—" : "$48.4K"}</strong>
            </div>
            <span className={styles.priceChange} data-direction={waiting ? undefined : "up"} data-held={waiting || undefined} aria-hidden={waiting || undefined}>+12.4% <span>24h</span></span>
          </div>
          <span className={styles.capPrice}><span>Price </span><strong>{waiting ? "—" : "$0.0₄484"}</strong></span>
          <HeaderFacts facts={[
            ...(graduated ? [{ label: "Liquidity", value: "$21.6K" }] : []),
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
  { id: "coin-terminal-verdict", title: "Docked trade bar with the risk level beside Buy", frame: "both", render: () =>
    <div className={styles.layout}>
      <div className={styles.market}>
        <CoinTerminal identity="Nogas" metadata="Graduated sale" price="$51.7K" chart="Market cap"
          overview="24h volume $289" activity="688 holders" foot={null} returns={{}} />
      </div>
      <CoinTradePlacement sheet={ExampleSheet} execution="Trade NOGAS" symbol="NOGAS"
        verdict={<CheckVerdictFrame level="medium" />} />
    </div> },
  { id: "coin-terminal-compact-header", title: "Coin page header: one band, figures beside the name (desktop); stacked when narrow", frame: "both",
    render: () => <CompactHeader coin="bonding" /> },
  { id: "coin-terminal-compact-header-graduated", title: "Graduated coin header: six figures, stage and links; links wrap rather than cut an address", frame: "both",
    render: () => <CompactHeader coin="graduated" /> },
  { id: "coin-terminal-compact-header-waiting", title: "Coin page header while figures arrive: each keeps its place", frame: "both",
    render: () => <CompactHeader coin="waiting" /> },
];

export default examples;
