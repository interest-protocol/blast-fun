import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";

import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

/** Aftermath's order lists of one wallet. These reads need no signature. Its lists of open limit orders do, and aren't read. */
const BASE = "https://aftermath.finance/api";
const PATHS = { openDca: "dca/active", pastDca: "dca/past", pastLimit: "limit-orders/past" } as const;
export type OrderListName = keyof typeof PATHS;
const MAX_BYTES = 4 * 1_024 * 1_024;

/** Totals come as `"123n"`, and the amounts of single trades as `"123"`. */
const atoms = z.union([z.string().regex(/^\d{1,39}n?$/), z.number().int().nonnegative()]).transform((value) => BigInt(String(value).replace("n", "")));
const atMs = z.number().int().positive();
const count = z.number().int().nonnegative();
const type = z.string().max(2_000).transform((value, context) => {
  try {
    return normalizeStructTag(value);
  } catch {
    context.addIssue("Not a coin type.");
    return z.NEVER;
  }
});
const address = z.string().regex(/^0x[0-9a-fA-F]{1,64}$/).transform((value) => normalizeSuiAddress(value));
const amount = z.object({ coin: type, amount: atoms });
const moment = z.object({ timestamp: atMs });

const dcaSchema = z.object({
  objectId: address,
  trades: z.array(z.object({ allocatedCoin: amount, buyCoin: amount, txnDigest: z.string(), txnTimestamp: atMs })),
  failed: z.array(z.object({ timestamp: atMs })),
  overview: z.object({
    recipient: address.nullish(), created: moment, allocatedCoin: amount, /** What it got so far. */ buyCoin: amount, totalSpent: atoms,
    intervalMs: count, totalTrades: count, tradesRemaining: count, nextTrade: moment.nullish(),
  }),
});
const limitSchema = z.object({
  objectId: address, recipient: address.nullish(), allocatedCoin: amount, /** The least it takes for all of it. */ buyCoin: amount,
  currentAmountSold: atoms, currentAmountBought: atoms, created: moment, finished: moment.nullish(), expiryTimestamp: atMs,
  status: z.enum(["Active", "Canceled", "Failed", "Filled", "Expired", "StopLossTriggered"]), outputToInputStopLossExchangeRate: z.number().nullish(),
});
export type DcaOrder = z.output<typeof dcaSchema>;
export type LimitOrder = z.output<typeof limitSchema>;
type OrderOf<Name extends OrderListName> = Name extends "pastLimit" ? LimitOrder : DcaOrder;
/** `complete`: false when an order had another shape and was left out. */
export type OrderPage<Name extends OrderListName> = Readonly<{ orders: readonly OrderOf<Name>[]; complete: boolean }>;

export function createOrderLists(transport: typeof fetch) {
  return async function list<Name extends OrderListName>(name: Name, walletAddress: string): Promise<OrderPage<Name>> {
    const response = await transport(`${BASE}/${PATHS[name]}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ walletAddress }), redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Aftermath answered ${response.status} to ${PATHS[name]}.`);
    }
    const text = await readBoundedText(response, MAX_BYTES);
    if (text === null) throw new Error(`Aftermath's answer to ${PATHS[name]} is too large.`);
    const rows = z.array(z.unknown()).parse(JSON.parse(text));
    const schema = (name === "pastLimit" ? limitSchema : dcaSchema) as unknown as z.ZodType<OrderOf<Name>>;
    const orders = rows.flatMap((row) => schema.safeParse(row).data ?? []);
    if (rows.length > 0 && orders.length === 0) throw new Error(`Aftermath's answer to ${PATHS[name]} has another shape.`);
    return { orders, complete: orders.length === rows.length };
  };
}
export type OrderLists = ReturnType<typeof createOrderLists>;
