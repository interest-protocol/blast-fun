import { CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import profile from "./Profile.module.css";
import styles from "./HistoryRow.module.css";
import { HistoryAsset, HistoryHeader, HistoryPerson, HistoryTime, HistoryRow, HistorySkeleton, LikedCoin } from "./HistoryRow.tsx";
const trade = {
  id: "1", digest: "9mRqxKcV3eXyBPsGvN4kU7Lq2DtWfAhZoJ8cY5nT1aE", kind: "trade_buy", venue: "Curve", wallet: "0x" + "a".repeat(64), timestamp_ms: "1789448400000",
  coin_type: "0x2::kite::KITE", symbol: "KITE", decimals: 6, coin_atoms: "20000000", quote_type: "0x3::usdc::USDC",
  quote_atoms: "9500000", quote_decimals: 6, quote_symbol: "USDC", refund_atoms: null, usd_value: "9.50",
} as const;
const transfer = { ...trade, venue: null, counterparty: "0x" + "b".repeat(64), usd_value: null };
import type { KitExample } from "../../kit/catalog/example.ts";

const lofi = CORE_COINS.find(coin => coin.symbol === "LOFI");
if (!lofi) throw new Error("Missing LOFI example coin");
const rewardType = CORE_COINS.find(coin => coin.symbol === "ONE")?.coinType;
if (!rewardType) throw new Error("Missing ONE reward example coin");

const visit = { key: trade.coin_type, coinType: trade.coin_type, symbol: trade.symbol, iconUrl: null };
const at = Number(trade.timestamp_ms);
const now = at + 3_600_000;

const examples: KitExample[] = [
  { id: "history-coins", title: "Coin visit and change", frame: "both", height: 200, render: () => <>
    <HistoryHeader at={at} now={now} tab="coins" />
    <div className={styles.row}>
      <div className={styles.coin}>
        <HistoryAsset coin={visit} time={<HistoryTime at={at} now={now} />} />
        <span className={styles.cap}>$4.88M</span><strong data-direction="up">+7.87%</strong>
      </div>
      <span className={styles.explorer} />
    </div>
  </> },
  { id: "history-wallets", title: "Wallet and profile visits", frame: "both", height: 260, render: () => <>
    <HistoryHeader at={at} now={now} tab="wallets" />
    {["Wallet", "Profile"].map(detail => <div key={detail} className={styles.row}>
      <div className={styles.coin}>
        <HistoryPerson name={detail === "Wallet" ? "a19b" : "kai"} label={detail === "Wallet" ? "0xa19b…c11e" : "@kai"}
          time={<HistoryTime at={at} now={now} />} detail={detail} />
      </div>
      <span className={styles.explorer} />
    </div>)}
  </> },
  { id: "history-likes", title: "Liked posts with and without a coin", frame: "both", height: 260, render: () => <>
    <HistoryHeader at={at} now={now} tab="likes" />
    {[lofi, null].map(coin => <div key={coin?.symbol ?? "post"} className={styles.row}>
      <div className={styles.coin}>
        <HistoryPerson name="kai" label={coin ? "First breakout after the migration" : "What are you watching?"}
          author="@kai" time={<HistoryTime at={at} now={now} />}
          detail={<LikedCoin symbol={coin?.symbol ?? null} artwork={coin ? {
            presaleId: trade.wallet, coinType: coin.coinType, iconUrl: coin.logoUrl,
          } : undefined} />} />
      </div>
      <span className={styles.explorer} />
    </div>)}
  </> },
  { id: "history-trades", title: "Trading activity", frame: "both", height: 320, render: () => <ul className={profile.historyList}><HistoryRow nowMs={now} event={trade} /><HistoryRow previous={trade.timestamp_ms} nowMs={now} event={{ ...trade, kind: "trade_sell", settlement: "gross" }} /></ul> },
  { id: "history-movement", title: "Sent and received", frame: "both", height: 350, render: () => <ul className={profile.historyList}><HistoryRow nowMs={now} event={{ ...transfer, kind: "transfer_out" }} /><HistoryRow previous={trade.timestamp_ms} nowMs={now} event={{ ...transfer, kind: "transfer_in" }} /></ul> },
  { id: "history-rewards", title: "Rewards and presales", frame: "both", height: 360, render: () => <ul className={profile.historyList}>
    <HistoryRow nowMs={now} event={{ ...trade, kind: "reward_paid", coin_atoms: null, quote_type: rewardType, quote_symbol: null, venue: null }} />
    <HistoryRow previous={trade.timestamp_ms} nowMs={now} event={{ ...trade, kind: "presale_claim", refund_atoms: "4000000", venue: null }} />
    <HistoryRow previous={trade.timestamp_ms} nowMs={now} event={{ ...trade, kind: "presale_commit", coin_atoms: "0", usd_value: null, venue: null }} />
  </ul> },
  { id: "history-loading", title: "Loading: rows in the real row's shape", frame: "both", height: 360, render: () => <HistorySkeleton count={4} /> },
];

export default examples;
