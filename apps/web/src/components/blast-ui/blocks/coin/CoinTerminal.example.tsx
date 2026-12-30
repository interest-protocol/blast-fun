import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { sampleCoin, sampleWallet } from "../../example-coins.ts";
import { PageHeader } from "../../PageHeader.tsx";
import { CoinHeaderChips } from "./CoinHeaderChips.tsx";
import { CoinActions, CoinProjectLinks } from "./CoinMetadataRow.tsx";
import { ExampleSheet } from "./CoinTerminal.example.client.tsx";
import { ChartCard, CoinTerminal, CoinTradePlacement } from "./CoinTerminal.tsx";
import { CheckVerdictFrame } from "./CheckVerdict.example.client.tsx";
import { HeaderFacts } from "./HeaderFacts.tsx";
import { PromoteLink } from "./PromoteLink.tsx";
import styles from "./bonding-coin.module.css";

const DEV = sampleWallet(0x5e9f);
const COIN = sampleCoin(0x7a3c, "QUARK");
const NOW = Date.UTC(2026, 11, 30);

type HeaderCase = "bonding" | "graduated" | "waiting";

/**
 * The coin page's header band with the parts the page passes (`MarketPriceRow` in the screen layer
 * draws the same markup): the addresses, chips and actions of its first row, then the seven figures every coin has.
 */
function CompactHeader({ coin }: Readonly<{ coin: HeaderCase }>) {
  const waiting = coin === "waiting";
  const graduated = coin === "graduated";
  return <div className={styles.page} data-coin-page="">
    <div className={styles.market}>
      <CoinTerminal coin={{ key: COIN, coinType: COIN, iconUrl: null, symbol: "QUARK" }} foot={null} returns={{}} chart="Market cap" overview={null} activity={null}
        identity={<div className={styles.identity} data-coin-identity="">
          <span className={styles.heroMark}><CoinMark detail coin={{ key: COIN, coinType: COIN, iconUrl: null, symbol: "QUARK" }} size={55} /></span>
          <PageHeader title={<span className={styles.coinName}>Quark Star <small>$QUARK</small></span>} />
        </div>}
        meta={{
          addresses: <span className={styles.addresses}>
            <span className={styles.coinAddress}><CopyAddress inline value={COIN} label="Coin" copyLabel="Copy full coin address" /></span>
            <span className={styles.creator}><CopyAddress inline value={DEV} label="Dev" copyLabel="Copy dev wallet address" name="@maralin" /></span>
          </span>,
          chips: <CoinHeaderChips launchedMs={waiting ? undefined : NOW - 98 * 86_400_000} now={NOW} venue={graduated ? "cetus" : null} graduated={graduated}
            links={<CoinProjectLinks coinType={COIN} links={graduated ? ["Website", "X", "Telegram"].map(label => ({ label, url: "https://example.com/" + label.toLowerCase() })) : []} />} />,
          actions: <CoinActions floating sharePending />,
          promote: <PromoteLink />,
        }}
        price={<div className={styles.marketPriceRow}><div className={styles.marketPrice}>
          <div className={styles.quote}>
            <div className={styles.quoteLead}>
              <span className={styles.quoteLabel} data-cap-label="">Market cap</span>
              <strong>{waiting ? "—" : "$48.4K"}</strong>
            </div>
          </div>
          <span className={styles.capPrice}>
            <span>Price </span><strong>{waiting ? "—" : "$0.0₄484"}</strong>
            <span className={styles.priceChange} data-direction={waiting ? undefined : "up"} data-held={waiting || undefined} aria-hidden={waiting || undefined}>+12.4% <span>24h</span></span>
          </span>
          <HeaderFacts waiting={waiting} facts={[
            { label: "24h volume", value: waiting ? undefined : "$8.1K" },
            // A coin on its curve has no pool yet, so its liquidity is a dash.
            { label: "Liquidity", value: graduated ? "$61.2K" : undefined },
            { label: "Holders", value: waiting ? undefined : "686" },
            { label: "ATH", value: waiting ? undefined : "$61.2K" },
            { label: "Supply", value: waiting ? undefined : "1B" },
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
        <CoinTerminal coin={{ key: COIN, coinType: COIN, iconUrl: null, symbol: "QUARK" }} identity="Quark Star" meta={{ addresses: null, chips: "Cetus" }} price="$48.4K" chart="Market cap"
          overview="24h volume $8,140" activity="686 holders" foot={null} returns={{}} />
      </div>
      <CoinTradePlacement sheet={ExampleSheet} execution="Trade QUARK" symbol="QUARK" />
    </div> },
  { id: "coin-terminal-verdict", title: "Docked trade bar: the risk level beside Buy on a tablet, Menu on a phone", frame: "both", render: () =>
    <div className={styles.layout}>
      <div className={styles.market}>
        <CoinTerminal coin={{ key: COIN, coinType: COIN, iconUrl: null, symbol: "QUARK" }} identity="Nova" meta={{ addresses: null, chips: "Cetus" }} price="$51.7K" chart="Market cap"
          overview="24h volume $289" activity="688 holders" foot={null} returns={{}} />
      </div>
      <CoinTradePlacement sheet={ExampleSheet} execution="Trade NOVA" symbol="NOVA"
        verdict={<CheckVerdictFrame level="medium" />} />
    </div> },
  { id: "coin-terminal-compact-header", title: "Coin page header: who the coin is, then its figures", frame: "both",
    render: () => <CompactHeader coin="bonding" /> },
  { id: "coin-terminal-compact-header-graduated", title: "Graduated coin header: its venue and links", frame: "both",
    render: () => <CompactHeader coin="graduated" /> },
  { id: "coin-terminal-compact-header-waiting", title: "Coin page header while figures arrive: each keeps its place", frame: "both",
    render: () => <CompactHeader coin="waiting" /> },
];

export default examples;
