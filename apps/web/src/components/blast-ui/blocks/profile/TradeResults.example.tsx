import type { KitExample } from "../../kit/catalog/example.ts";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { ProfileBoard, ProfileIdentity, ProfileRecord } from "./ProfileBoard.tsx";
import { CoinResults, SaleGraph, SaleRow, TradeStats } from "./TradeResults.tsx";
import { PresaleHeader } from "./PresaleRows.tsx";
import { pnl } from "./example-pnl.ts";
import styles from "./TradeResults.module.css";

const sale: SmartMoneyFill = {
  wallet: null, callsign: "kai", avatarUrl: null, smart: false, timestampMs: 1789448400000,
  coin: "0xb::coin::NOVA", position: "sale", side: "sell", venue: "Blast", symbol: "NOVA",
  decimals: 9, icon: null, amount: "5000000000", quote: "0x2::sui::SUI", quoteAmount: "4000000000",
  digest: "1".repeat(32), usd: "10.00", costUsd: "40.00", profitUsd: "-30.00", returnPct: "-75",
};
const win = { ...sale, position: "gain", coin: "0xa::coin::KSTL", symbol: "KSTL", usd: "216", costUsd: "120", profitUsd: "96", returnPct: "80" };
const prices = [100,103,101,96,98,105,107,104,112,118,116,124,121,133,130,144,158,149,154,143,147,153,167,165,174,168,180];
const chart = (symbol: string, values: number[]) => <SaleGraph symbol={symbol} points={values.map((close, i) => ({ minute: i * 2, close: String(close) }))} />;
const examples: KitExample[] = [
  { id: "profile-trade-results", title: "Public results and sale", frame: "both", height: 1260, render: () =>
    <ProfileBoard label="Sample public trader" identity={<ProfileIdentity avatar={<AvatarBall decorative name="Kai" size="xl" toneKey="kai" />} name="Kai Moreno" handle="kai" bio="Sample profile · Demo trades" actions={null} />}>
      <ProfileRecord label="Trading PnL" amount="+$66.00" tone="up" />
      <TradeStats scores={[{ wallet: null, callsign: "kai", avatarUrl: null, smart: false, buys: 2, sells: 2, wins: 1, losses: 1, realizedUsd: "66" }]} />
      <div className={styles.feed}>
        <PresaleHeader title="Sales" detail="Realized PnL" />
        <SaleRow sale={win} nowMs={win.timestampMs + 300000} chart={chart(win.symbol, prices)} />
        <SaleRow sale={{ ...sale, timestampMs: sale.timestampMs - 10500000 }} nowMs={sale.timestampMs + 300000} chart={chart(sale.symbol, [...prices].reverse())} />
      </div>
    </ProfileBoard> },
  { id: "profile-trade-quiet", title: "Sale without a chart and owner coin results", frame: "both", height: 860, render: () => <>
    <SaleRow sale={sale} nowMs={sale.timestampMs + 120000} chart={<SaleGraph symbol={sale.symbol} points={null} />} />
    <CoinResults pnl={pnl} callsign="kai" own />
  </> },
];
export default examples;
