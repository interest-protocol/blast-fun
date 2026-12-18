import { CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { HistoryRow, HistorySkeleton } from "./HistoryRow.tsx";
const trade = {
  id: "1", digest: "9mRqxKcV3eXyBPsGvN4kU7Lq2DtWfAhZoJ8cY5nT1aE", kind: "trade_buy", venue: "Curve", wallet: "0x" + "a".repeat(64), timestamp_ms: "1789448400000",
  coin_type: "0x2::kite::KITE", symbol: "KITE", decimals: 6, coin_atoms: "20000000", quote_type: "0x3::usdc::USDC",
  quote_atoms: "9500000", quote_decimals: 6, quote_symbol: "USDC", refund_atoms: null, usd_value: "9.50",
} as const;
const transfer = { ...trade, venue: null, counterparty: "0x" + "b".repeat(64), usd_value: null };
import type { KitExample } from "../../kit/catalog/example.ts";

const rewardType = CORE_COINS.find(coin => coin.symbol === "ONE")?.coinType;
if (!rewardType) throw new Error("Missing ONE reward example coin");

const examples: KitExample[] = [
  { id: "history-trades", title: "Trading activity", frame: "both", height: 320, render: () => <ul><HistoryRow nowMs={Number(trade.timestamp_ms) + 3600000} event={trade} /><HistoryRow nowMs={Number(trade.timestamp_ms) + 3600000} event={{ ...trade, kind: "trade_sell", settlement: "gross" }} /></ul> },
  { id: "history-movement", title: "Sent and received", frame: "both", height: 350, render: () => <ul><HistoryRow nowMs={Number(trade.timestamp_ms) + 3600000} event={{ ...transfer, kind: "transfer_out" }} /><HistoryRow nowMs={Number(trade.timestamp_ms) + 3600000} event={{ ...transfer, kind: "transfer_in" }} /></ul> },
  { id: "history-rewards", title: "Reward and presale claim", frame: "both", height: 360, render: () => <ul><HistoryRow nowMs={Number(trade.timestamp_ms) + 3600000} event={{ ...trade, kind: "reward_paid", coin_atoms: null, quote_type: rewardType, quote_symbol: null, venue: null }} /><HistoryRow nowMs={Number(trade.timestamp_ms) + 3600000} event={{ ...trade, kind: "presale_claim", refund_atoms: "4000000", venue: null }} /></ul> },
  { id: "history-loading", title: "Loading: rows in the real row's shape", frame: "both", height: 360, render: () => <HistorySkeleton count={4} /> },
];

export default examples;
