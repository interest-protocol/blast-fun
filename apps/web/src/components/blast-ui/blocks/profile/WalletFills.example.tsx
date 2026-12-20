import { BLAST_V1_COINS, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { receiptTimeline } from "./wallet-research.ts";
import { ReceiptList, RoutedFills, WalletFills } from "./WalletFills.tsx";

const buy = {
  id: "1", kind: "trade_buy", digest: "A".repeat(44), timestamp_ms: "1767225600123",
  coin_type: "0x" + "1".repeat(64) + "::test::TEST", symbol: "TEST", coin_atoms: "16000000000000001", decimals: 9,
  quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "48589509",
  usd_value: "0.001", venue: null, settlement: "wallet",
} as const;

const routed = {
  digest: buy.digest, timestamp: "2026-01-01T00:00:00.123Z", payer: "0x" + "1".repeat(64),
  recipient: "0x" + "0".repeat(64), checkpoint: 9000000, net_gas_mist: "100000",
  input: { coin_type: SUI_POOL_QUOTE.coinType, atoms: buy.quote_atoms },
  output: { coin_type: BLAST_V1_COINS[0].coinType, atoms: "106451341031" },
};

const examples: KitExample[] = [
  { id: "wallet-receipt", title: "Two fills, one receipt", frame: "both", height: 360,
    render: () => <ReceiptList address={routed.payer} groups={receiptTimeline([buy, { ...buy, id: "2" }], [routed])} /> },
  { id: "wallet-fills-routed", title: "Routed swaps and destinations", frame: "both", height: 480,
    render: () => <RoutedFills trades={[routed,
      { ...routed, digest: "B".repeat(44), recipient: routed.payer, output: { coin_type: buy.coin_type, atoms: "10000" } },
    ]} /> },
  { id: "wallet-fills", title: "Buys and sells with receipts", frame: "both", height: 480,
    render: () => <WalletFills trades={[buy,
      { ...buy, id: "2", kind: "trade_sell", settlement: "gross", symbol: "MANIFEST", usd_value: "18890000", quote_atoms: "16000000000002222" },
      { ...buy, id: "3", quote_symbol: "MANIFEST", quote_atoms: "200000000000", usd_value: null },
    ]} /> },
  { id: "wallet-fills-missing", title: "Missing quote units and dollar price", frame: "both", height: 280,
    render: () => <WalletFills trades={[{ ...buy, quote_decimals: null, usd_value: null }]} /> },
];
export default examples;
