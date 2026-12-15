import type { KitExample } from "../../kit/catalog/example.ts";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { CoinResults, SaleRow, TradeStats } from "./TradeResults.tsx";
import { pnl } from "./example-pnl.ts";

const sale: SmartMoneyFill = {
  wallet: null, callsign: "kai", avatarUrl: null, smart: false, timestampMs: 1789448400000,
  coin: "0xb::coin::NOVA", position: "sale", side: "sell", venue: "Blast", symbol: "NOVA",
  decimals: 9, icon: null, amount: "5000000000", quote: "0x2::sui::SUI", quoteAmount: "4000000000",
  digest: "1".repeat(32), usd: "10.00", costUsd: "40.00", profitUsd: "-30.00", returnPct: "-75",
};
const examples: KitExample[] = [
  { id: "profile-trade-results", title: "Public results and sale", frame: "both", height: 640, render: () => <>
    <CoinResults pnl={pnl} callsign="kai" own={false} />
    <TradeStats scores={[{ wallet: null, callsign: "kai", avatarUrl: null, smart: false, buys: 2, sells: 1, wins: 0, losses: 1, realizedUsd: "-30" }]} />
    <SaleRow sale={sale} nowMs={sale.timestampMs + 120000} />
  </> },
];
export default examples;
