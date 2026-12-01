import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { POPULATED, page } from "./home-tabs-fixtures.ts";
import { presaleDetail } from "./presale-fixtures.ts";

export const BLASTY = {
  coinType: "0xe7a1a9ee8778d93fbbb968fa0cd82e4925c12dc972b631cc7dff82e1e103b235::blasty::BLASTY",
  poolKey: "blast_curve:0xc35f52bea027edd3c31355d4b2cecbc306de35d871030a4ebd5b28b265a4def9",
  digest: "2FSWG56a9b5Ldcp4SkNSSmbyUe91qsayiVDgbA8pKanK",
  cursor: "350570128:33:0:0",
  timestampMs: 1795976843167,
  quoteAtoms: "2000000000",
  coinAtoms: "120650884306468",
  usd: "1.32709392",
} as const;

export const SUI = indexedPoolCoin(SUI_COIN_TYPE)!;
export const LISTED_ID = "0x" + "7".repeat(64);
export const GRADUATED_ID = "0x" + "8".repeat(64);

export function solidCases() {
  const open = presaleDetail("open");
  const listed = { ...presaleDetail("trading"), presale: {
    ...presaleDetail("trading").presale, presale_id: LISTED_ID, name: "NOGAS fixture", symbol: "NOGAS", venue: "bluefin" as const,
    sale_token: POPULATED[4]!.coin_type,
  } };
  const rows = page([
    { ...POPULATED[0]!, coin_type: BLASTY.coinType, name: "Blasty", symbol: "BLASTY", launch_id: BLASTY.poolKey.split(":")[1]! },
    { ...POPULATED[6]!, coin_type: SUI_COIN_TYPE, quote: { type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 } },
    { ...POPULATED[3]!, name: "JOEY fixture", symbol: "JOEY", launch_id: GRADUATED_ID },
    { ...POPULATED[4]!, name: "NOGAS fixture", symbol: "NOGAS", presale_id: LISTED_ID, venue: "bluefin" },
    { ...POPULATED[5]!, name: open.presale.name, symbol: open.presale.symbol, presale_id: open.presale.presale_id,
      quote: { type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 } },
  ]);
  return { open, listed, rows };
}
