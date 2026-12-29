import type { Pool } from "pg";
import { z } from "zod";

import { publicErrorResponse, safeRouteHandler } from "@blast/core/lib/http-errors.ts";
import { errorLabel, recordMetric } from "@blast/core/lib/metrics.ts";
import type { ClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import type { RateLimitPort } from "@blast/core/lib/web-security/rate-limits.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { socialDigestSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { boundedText, sameOrigin } from "@blast/server/modules/launchpad-telemetry/http.ts";

const BODY_LIMIT = 4_096;
const BODY_DEADLINE_MS = 1_500;
/** Nobody waits for the answer, so a slow database gives the connection back soon. */
const TIMEOUTS = Object.freeze({ statementTimeoutMs: 1_000, lockTimeoutMs: 500, idleInTransactionMs: 1_000 });

const address = z.string().regex(/^0x[0-9a-f]{64}$/);
const coinType = z.string().max(512).regex(/^0x[0-9a-f]{1,64}::[\w:<>, ]+$/);
/** A u64 as Aftermath's API writes it. */
const atoms = z.string().regex(/^\d{1,20}n$/);
const count = z.number().int().nonnegative();
const cap = z.number().positive();
const trigger = z.strictObject({ cap, by: z.enum(["cap", "percent"]), typed: z.string().max(64).regex(/^[^\0]*$/) });

const order = {
  walletAddress: address,
  allocateCoinType: coinType,
  allocateCoinAmount: atoms,
  buyCoinType: coinType,
  integratorFee: z.strictObject({ feeBps: count, feeRecipient: address }).optional(),
};
const common = {
  txDigest: socialDigestSchema,
  ticket: z.strictObject({
    paid: z.strictObject({ coinType, amount: atoms, swap: z.strictObject({ digest: socialDigestSchema, received: atoms }).optional() }),
    marketCap: cap,
    target: trigger.optional(),
    stop: trigger.optional(),
  }),
};
const orderRecord = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("limit"),
    request: z.strictObject({
      ...order,
      expiryDurationMs: count,
      outputToInputExchangeRate: z.number().positive(),
      outputToInputStopLossExchangeRate: z.number().positive().optional(),
    }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("dca"),
    request: z.strictObject({
      ...order,
      customRecipient: address.optional(),
      frequencyMs: count,
      tradesAmount: count,
      delayTimeMs: count,
      maxAllowableSlippageBps: count,
      coinPerTradeAmount: atoms,
      strategy: z.strictObject({ minPrice: atoms, maxPrice: atoms }).optional(),
    }),
  }),
]);

function parse(text: string): z.infer<typeof orderRecord> | null {
  try {
    return orderRecord.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

const refuse = (code: string, status: number) =>
  publicErrorResponse(code, "The order record was not stored.", status, { headers: { "Cache-Control": "no-store" } });

/**
 * `POST /api/launchpad/order-records`: what a trader asked Aftermath for, sent by the page as it sends the signed
 * order. Every different report of a transaction stays. The answer never holds a stored value.
 */
export function createOrderRecordHandler({ expectedOrigin, pool, limiter }: Readonly<{
  expectedOrigin: string;
  pool: () => Pool;
  limiter: () => RateLimitPort;
}>): (request: Request, client: ClientAddress) => Promise<Response> {
  return safeRouteHandler(async (request: Request, client: ClientAddress) => {
    if (!sameOrigin(request, expectedOrigin)) return refuse("ORIGIN_INVALID", 403);
    const read = await boundedText(request, BODY_LIMIT, BODY_DEADLINE_MS);
    if ("refused" in read) return refuse("ORDER_RECORD_INVALID", read.refused);
    const record = parse(read.text);
    if (!record) {
      // A page that sends another shape than this one keeps no records: this count is how we notice.
      recordMetric("orders.record", { result: "rejected" });
      return refuse("ORDER_RECORD_INVALID", 400);
    }
    try {
      if (!(await limiter().consume("order_record", { ip: client.rateKey })).allowed) {
        recordMetric("orders.record", { result: "limited" });
        return refuse("RATE_LIMITED", 429);
      }
      const { rowCount } = await withTransaction(pool(), (transaction) => transaction.forModule("order-records").write(
        "mission_control_order_records",
        `INSERT INTO mission_control_order_records (tx_digest, wallet, kind, request, ticket) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
         ON CONFLICT DO NOTHING`,
        [record.txDigest, record.request.walletAddress, record.kind, JSON.stringify(record.request), JSON.stringify(record.ticket)],
      ), { timeouts: TIMEOUTS });
      recordMetric("orders.record", { result: rowCount === 1 ? "stored" : "duplicate" });
    } catch (error) {
      recordMetric("orders.record", { result: "dropped", reason: errorLabel(error) });
      return refuse("ORDER_RECORD_UNAVAILABLE", 503);
    }
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  });
}
