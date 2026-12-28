import { TransactionDataBuilder } from "@mysten/sui/transactions";

import { encode } from "./aftermath-orders.ts";
import type { OrderToPlace } from "./order-transaction.ts";

/** A market cap in dollars, and the text it was typed as: a cap, or a percent from the coin's own. */
type Trigger = Readonly<{ cap: number; by: "cap" | "percent"; typed: string }>;

/** What the trader set on the page, which the request to Aftermath does not say. */
export type OrderTicketRecord = Readonly<{
  /** `swap`: what turned it into the coin the order spends, and how much of that it brought. */
  paid: Readonly<{ coinType: string; amount: bigint; swap?: Readonly<{ digest: string; received: bigint }> }>;
  marketCap: number;
  target?: Trigger;
  stop?: Trigger;
}>;

const PATH = "/api/launchpad/order-records";
const RETRY_MS = 5_000;

/**
 * Tells our server what the trader asked for with the order they just signed: a limit order's price, stop loss and expiry
 * cannot be read back from its transaction. It returns at once, never throws, and no order waits for its answer. The server
 * keeps the same report once, so a second try is safe.
 */
export function recordOrder(bytes: Uint8Array, order: OrderToPlace, ticket: OrderTicketRecord): void {
  try {
    const body = encode({ txDigest: TransactionDataBuilder.getDigestFromBytes(bytes), ...order, ticket });
    const send = async () => fetch(PATH, { method: "POST", headers: { "content-type": "application/json" }, body, credentials: "same-origin", keepalive: true });
    const again = () => void setTimeout(() => void send().catch(() => undefined), RETRY_MS);
    void send().then(({ status }) => { if (status >= 500) again(); }, again);
  } catch {
    // The record is ours to miss; the order goes on.
  }
}
