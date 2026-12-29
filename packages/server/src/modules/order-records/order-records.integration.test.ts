import assert from "node:assert/strict";
import test from "node:test";

import { toBase58 } from "@mysten/sui/utils";

import { createPool, migrateDatabase } from "@blast/core/modules/database/admin.ts";
import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { createOrderRecordHandler } from "@blast/server/modules/order-records/route.ts";
import { testClient } from "../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { urlAs } from "../../../../core/test/fixtures/modules/database/role-fixtures.ts";

process.env.MISSION_CONTROL_METRICS = "off";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const ORIGIN = "https://blast.fun";
const WALLET = `0x${"c0".repeat(32)}`;
const DIGEST = toBase58(new Uint8Array(32).fill(7));
const limit = {
  kind: "limit",
  txDigest: DIGEST,
  ticket: { paid: { coinType: "0x2::sui::SUI", amount: "5000000000n", swap: { digest: DIGEST, received: "39000003n" } }, marketCap: 1_000_000, target: { cap: 2_000_000, by: "percent", typed: "100" }, stop: { cap: 700_000.5, by: "cap", typed: "700,000.5" } },
  request: {
    walletAddress: WALLET,
    allocateCoinType: `0x${"a1".repeat(32)}::coin::COIN`,
    allocateCoinAmount: "18446744073709551615n",
    buyCoinType: "0x2::sui::SUI",
    expiryDurationMs: 604_800_000,
    outputToInputExchangeRate: 0.000000123,
    outputToInputStopLossExchangeRate: 4.3e-8,
    integratorFee: { feeBps: 100, feeRecipient: WALLET },
  },
};
const post = (body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/launchpad/order-records`, { method: "POST", headers: { origin }, body: JSON.stringify(body) });

test("an order record keeps what was asked, once per report, whatever anyone else reports of it", { skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set" }, async () => {
  const admin = createPool(databaseUrl!, { max: 2 });
  const web = createRuntimePool(urlAs(databaseUrl!, "blast_web"), { connectionTimeoutMs: 2_000, idleInTransactionMs: 15_000, idleTimeoutMs: 1_000, lockTimeoutMs: 3_000, max: 2, statementTimeoutMs: 8_000 }, "order-records-suite");
  const clear = async () => {
    await admin.query("DELETE FROM mission_control_order_records WHERE wallet = $1", [WALLET]);
    await admin.query("DELETE FROM mission_control_rate_limit_windows WHERE policy_name = 'order_record'");
  };
  try {
    await migrateDatabase(admin);
    await clear();
    const send = createOrderRecordHandler({
      expectedOrigin: ORIGIN,
      pool: () => web,
      limiter: () => new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "order-records-test-pepper-of-32-characters" }),
    });
    const status = async (request: Request) => (await send(request, testClient("198.51.100.42"))).status;

    assert.equal(await status(post(limit)), 204);
    assert.equal(await status(post(limit)), 204);
    const other = { ...limit, ticket: { ...limit.ticket, marketCap: 1 } };
    assert.equal(await status(post(other)), 204);
    // A digest that starts with zero bytes is shorter.
    const short = { ...limit, txDigest: toBase58(new Uint8Array(32).fill(1, 4)) };
    assert.equal(await status(post(short)), 204);
    assert.equal(await status(post(limit, "https://foreign.test")), 403);
    assert.equal(await status(post({ ...limit, request: { ...limit.request, allocateCoinAmount: 5 } })), 400);
    assert.equal(await status(post({ ...limit, note: "x" })), 400);

    const { rows } = await admin.query("SELECT tx_digest, wallet, kind, request, ticket FROM mission_control_order_records WHERE wallet = $1 ORDER BY record_id", [WALLET]);
    assert.deepEqual(rows, [limit, other, short].map(({ txDigest, kind, request, ticket }) => ({ tx_digest: txDigest, wallet: WALLET, kind, request, ticket })));
  } finally {
    await clear().catch(() => undefined);
    await Promise.all([admin.end(), web.end()]);
  }
});
