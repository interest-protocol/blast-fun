import { z } from "zod";

/** A person's DCAs and limit orders at Aftermath, on all their wallets, for the iPhone app. Nothing here makes or ends one. */
export const STANDING_ORDERS_PATH = "/api/social/me/standing-orders";

export const standingOrderListSchema = z.enum(["open", "past"]);
export type StandingOrderList = z.infer<typeof standingOrderListSchema>;
export const STANDING_ORDERS_PAGE = 50;
export const standingOrdersLimitSchema = z.coerce.number().int().min(1).max(100);
/** `after=<read_at_ms>`: the app has that answer on the screen and waits for a newer one. Without it the last one comes at once. */
export const standingOrdersAfterSchema = z.string().regex(/^\d{1,15}$/).transform(Number);
/** When the lists of the first page were read, and the last order's time and id. The app sends it back as it came. */
export const standingOrdersCursorSchema = z.string().regex(/^\d{1,15}-\d{1,15}-0x[0-9a-f]{64}$/);
/** A DCA can have hundreds of trades. */
export const STANDING_ORDER_FILLS = 20;

const address = z.string().regex(/^0x[0-9a-f]{64}$/);
const atoms = z.string().regex(/^\d{1,39}$/);
const atMs = z.number().int().positive();
const count = z.number().int().nonnegative();
/** Null when nobody knows them. Then no amount can be shown. */
const coin = { coin_type: z.string(), symbol: z.string().nullable(), decimals: z.number().int().min(0).max(255).nullable() };
const kind = z.enum(["dca", "limit"]);

export const standingOrderSchema = z.object({
  id: address, kind,
  /** `stopped`: its stop loss. `ended`: a DCA that is over with trades left; Aftermath doesn't say why. */
  state: z.enum(["open", "completed", "stopped", "cancelled", "expired", "failed", "ended"]),
  /** Dollars, then SUI, then other quote coins are what a coin is bought with. */
  side: z.enum(["buy", "sell"]),
  wallet: z.object({ address, kind: z.string(), app: z.string().nullable() }),
  /** Only when the coins go to another wallet. */
  recipient: address.nullable(),
  pay: z.object({ ...coin, atoms, done_atoms: atoms }),
  receive: z.object({ ...coin, done_atoms: atoms }),
  created_at_ms: atMs, /** Null while it runs, and when Aftermath doesn't say. */ ended_at_ms: atMs.nullable(),
  dca: z.object({
    trades: count, trades_left: count, interval_ms: count, /** Null when it isn't known. */ next_at_ms: atMs.nullable(), failed: count,
    /** The newest first, `STANDING_ORDER_FILLS` at most. */
    fills: z.array(z.object({ digest: z.string(), at_ms: atMs, pay_atoms: atoms, receive_atoms: atoms })).max(STANDING_ORDER_FILLS),
  }).nullable(),
  limit: z.object({ /** For all of it. */ least_atoms: atoms, /** Null: never. */ expires_at_ms: atMs.nullable(), has_stop_loss: z.boolean() }).nullable(),
});
export type StandingOrder = Readonly<z.infer<typeof standingOrderSchema>>;

/** Orders that may exist and aren't in the answer. */
export const unreadOrdersSchema = z.object({
  wallet: address, kind,
  /** Aftermath lists open limit orders only for the wallet's signature, which this server doesn't have. */
  reason: z.enum(["signature_needed", "unavailable"]),
});
export type UnreadOrders = Readonly<z.infer<typeof unreadOrdersSchema>>;

export const standingOrdersSchema = z.object({
  /** When the oldest part of the answer was read. */
  as_of_ms: atMs,
  /** When its newest part was read: `after` of the next call, so no part of the next answer is older than this one. */
  read_at_ms: atMs,
  /** When to ask again. At once when this is the last answer, or when a wallet is still being read. */
  next_read_ms: count,
  orders: z.array(standingOrderSchema), unread: z.array(unreadOrdersSchema), next_cursor: standingOrdersCursorSchema.nullable(),
});
export type StandingOrders = Readonly<z.infer<typeof standingOrdersSchema>>;
