import { z } from "zod";
import { socialAddressSchema } from "./primitives.ts";

export const WALLET_TRADE_LIMIT = 50;
const atoms = z.string().regex(/^[0-9]+$/);
const decimals = z.number().int().min(0).max(255).nullable();
const walletTrade = z.strictObject({
  id: z.string().min(1),
  digest: z.string().min(1),
  timestamp_ms: atoms,
  kind: z.enum(["trade_buy", "trade_sell"]),
  coin_type: z.string().min(1),
  symbol: z.string(),
  decimals,
  coin_atoms: atoms.nullable(),
  quote_type: z.string(),
  quote_symbol: z.string().nullable(),
  quote_decimals: decimals,
  quote_atoms: atoms.nullable(),
  usd_value: z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/).nullable(),
  settlement: z.enum(["wallet", "gross"]),
  venue: z.string().nullable(),
});

/** All indexed fills of one coin at the first page's cut. Null amounts are incomplete. */
const walletTradeTotal = walletTrade.pick({
  kind: true, decimals: true, coin_atoms: true, quote_symbol: true, quote_atoms: true,
  quote_decimals: true, usd_value: true,
}).extend({
  count: z.number().int().positive(),
  gross: z.boolean(),
  quote_type: z.string().nullable(),
});

/** Public fills for one address. Unresolved trades and other markets are outside this feed. */
export const walletTradesSchema = z.strictObject({
  address: socialAddressSchema,
  scope: z.literal("indexed_blast_trades"),
  market_through: atoms,
  receipts_through: atoms,
  trades: z.array(walletTrade).max(WALLET_TRADE_LIMIT),
  summary: z.array(walletTradeTotal).max(2).optional(),
  next: z.string().max(200).nullable(),
});
export type WalletTrades = z.infer<typeof walletTradesSchema>;
