import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { createOrderRecordHandler } from "@blast/server/modules/order-records/route.ts";
import type { PrivateHandlers } from "./handler.ts";

export const ORDER_RECORD_HANDLERS = {
  "orders.record": (request, { client }) => handler()(request, client),
} satisfies PrivateHandlers;

const handler = () => processSingleton("order-records.handler", () => createOrderRecordHandler({
  expectedOrigin: runtimeConfig().siteOrigin,
  pool: () => databaseFor("write"),
  limiter: () => new PostgresRateLimitEnforcer({ pool: databaseFor("write"), subjectPepper: runtimeConfig().subjectPepper }),
}));
