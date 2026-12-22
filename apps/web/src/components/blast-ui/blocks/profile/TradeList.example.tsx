import { BLAST_V1_COINS, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { ExampleTrades } from "./TradeList.example.client.tsx";
import { fillRow, receiptRows, type Fill } from "./trade-rows.ts";
import { receiptTimeline } from "./wallet-research.ts";

const WALLET = "0x" + "1".repeat(64);
const NOW = Date.UTC(2026, 0, 1, 2);
const buy: Fill = {
  id: "1", kind: "trade_buy", digest: "A".repeat(44), timestamp_ms: "1767225600123",
  coin_type: "0x" + "1".repeat(64) + "::test::TEST", symbol: "TEST", coin_atoms: "16000000000000001", decimals: 9,
  quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "48589509",
  usd_value: "52.80", venue: null, settlement: "wallet",
};
const sale: Fill = { ...buy, id: "2", kind: "trade_sell", settlement: "gross", symbol: "SWARMNETWORK", usd_value: "18890000", quote_atoms: "16000000000002222" };
const unpriced: Fill = { ...buy, id: "3", quote_symbol: "MANIFEST", quote_atoms: "200000000000", usd_value: null };
const routed = {
  digest: "B".repeat(44), timestamp: "2026-01-01T00:00:00.123Z", payer: WALLET, recipient: WALLET, checkpoint: 9000000, net_gas_mist: "100000",
  input: { coin_type: SUI_POOL_QUOTE.coinType, atoms: "4858950900" }, output: { coin_type: BLAST_V1_COINS[0].coinType, atoms: "106451341031" },
};
const rows = [buy, sale, { ...sale, id: "4", symbol: "TIDE", usd_value: "18.20" }, unpriced].map(fill => fillRow(fill, WALLET));

const examples: KitExample[] = [
  { id: "trade-list", title: "Buys, sales with results and a trade with no price", frame: "both", height: 480, render: () => <ExampleTrades nowMs={NOW} rows={rows} results={[["2", { profitUsd: "1122380.55", returnPct: "1245.7" }], ["4", { profitUsd: "-4.10", returnPct: "-18.4" }]]} /> },
  { id: "trade-list-routed", title: "Routed swaps", frame: "both", height: 480, render: () => <ExampleTrades nowMs={NOW} rows={receiptRows(receiptTimeline([], [routed, { ...routed, digest: "C".repeat(44), recipient: "0x" + "0".repeat(64), output: { coin_type: buy.coin_type, atoms: "10000" } }]), WALLET)} /> },
  { id: "trade-list-empty", title: "No trades yet", frame: "both", height: 480, render: () => <ExampleTrades nowMs={NOW} rows={[]} /> },
  { id: "trade-list-loading", title: "Loading", frame: "both", height: 480, render: () => <ExampleTrades nowMs={NOW} pending rows={[]} /> },
];

export default examples;
