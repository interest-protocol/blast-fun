import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { resolveCoinType } from "@blast/server/modules/launchpad-coin/resolve.ts";
import { postQuantumCoinSql } from "@blast/server/modules/social/read-model/verified-team.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { createAdminQuantumMarkRoute } from "./route.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 2, statementTimeoutMs: 10_000 };
const DIGEST = "ByN9BCxtGcUCd1Gn9a6rVYTN6nzCheUrksNyydQu1gKq";
const OUTSIDE = `0x${"5".repeat(64)}::qcat::QCAT`;
const LAUNCH = `0x${"ab".repeat(32)}`;
const BLAST = `0x${"cd".repeat(32)}::meme::MEME`;

/** The route as the backend runs it (`blast_web`), and the one read every page shows the atom from, on both roles. */
test("the admin website marks an outside coin quantum, takes it back, and never touches a Blast launch", { skip }, async () => {
  const database = await freshTestDatabase();
  const { url } = database;
  const admin = createPool(url, { max: 2 });
  const web = createRuntimePool(urlAs(url, "blast_web"), POOL, "quantum-web");
  const replica = createRuntimePool(urlAs(url, "blast_replica"), POOL, "quantum-replica");
  try {
    await admin.query(`INSERT INTO coins (coin_type, decimals, launcher, creator, metadata, pool_key, created_checkpoint, created_at_ms)
      VALUES ($1, 9, '0xc0ffee', '0xc0ffee', '{"name":"Meme","symbol":"MEME","description":"","icon_url":""}', $2, 900, 1790000000000)`, [BLAST, `blast_curve:${LAUNCH}`]);
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      VALUES ($1, 'blast_curve', $2, '0x2::sui::SUI', 'live', 900, 1790000000000)`, [`blast_curve:${LAUNCH}`, BLAST]);
    const route = createAdminQuantumMarkRoute(() => web, async () => ({ status: "quantum", digest: DIGEST }));
    const mark = async (target: string, marked: boolean, reason: string) => {
      const response = await route(new Request("https://backend.test/api/admin/quantum-mark", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target, marked, reason }),
      }));
      return { status: response.status, body: await response.json() as { changed?: boolean; error?: { code: string } } };
    };
    const atoms = () => Promise.all([web, replica].map(async (pool) =>
      (await pool.query<{ digest: string | null }>(`SELECT ${postQuantumCoinSql("$1::text")} AS digest`, [OUTSIDE])).rows[0]?.digest ?? null));

    assert.deepEqual(await atoms(), [null, null]);
    const blast = await mark(BLAST, true, "try");
    assert.deepEqual([blast.status, blast.body.error?.code], [409, "BLAST_LAUNCH"]);
    assert.equal((await admin.query("SELECT 1 FROM social_operator_log")).rowCount, 0, "a refused change logs nothing");

    assert.deepEqual([(await mark(OUTSIDE, true, "Jose: QCAT")).body.changed, (await mark(OUTSIDE, true, "again")).body.changed], [true, false]);
    assert.deepEqual(await atoms(), [DIGEST, DIGEST]);
    const page = (coinType = OUTSIDE) => resolveCoinType(coinType, autocommitReader(replica, "social", { label: "quantum-page" }), async () => ({ name: "QCAT", symbol: "QCAT", iconUrl: null }));
    const marked = { kind: "generic", coinType: OUTSIDE, name: "QCAT", symbol: "QCAT", postQuantum: DIGEST } as const;
    assert.deepEqual(await page(), marked, "the coin's own page has the mark");
    const launched = { kind: "launch", coinType: BLAST, launchId: LAUNCH } as const;
    assert.deepEqual(await page(BLAST), launched);
    await admin.query("INSERT INTO social_coin_trust (coin_type, verified_by, verified_at_ms, note) SELECT coin, 'test', 1790000000000, 'Checked' FROM unnest($1::text[]) coin", [[OUTSIDE, BLAST]]);
    assert.deepEqual(await page(BLAST), { ...launched, verifiedTeam: true }, "a coin from a Blast curve, the kind the admin website checks");
    assert.deepEqual(await page(), { ...marked, verifiedTeam: true }, "and the check, once we know who is behind it");
    await admin.query("DELETE FROM social_coin_trust");
    const listed = await (await route(new Request("https://backend.test/api/admin/quantum-mark"))).json() as { coins: { marked_at_ms: number }[]; truncated: boolean };
    assert.deepEqual({ ...listed, coins: listed.coins.map((row) => ({ ...row, marked_at_ms: null })) }, {
      coins: [{ target: OUTSIDE, publish_digest: DIGEST, marked_by: "admin-console", marked_at_ms: null, note: "Jose: QCAT" }], truncated: false,
    });

    // A Blast launch recorded only after its coin was marked keeps one row, its own.
    await admin.query(`WITH account AS (INSERT INTO social_accounts (account_id, privy_did, callsign) VALUES (gen_random_uuid(), 'did:privy:quantum-mark-test', 'quantummark') RETURNING account_id)
      INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, published_launch_id, published_at, publication)
      SELECT gen_random_uuid(), account_id, 1, '{}', $1, $2, now(), '{"postQuantum":{},"steps":{"publish_coin":{"digest":"own"}}}' FROM account`, [OUTSIDE, LAUNCH]);
    const rowsOf = async () => (await web.query("SELECT publish_digest FROM social_post_quantum_launches WHERE coin_type = $1", [OUTSIDE])).rows;
    assert.deepEqual(await rowsOf(), [{ publish_digest: "own" }]);
    assert.equal((await mark(OUTSIDE, true, "try")).status, 409);
    await admin.query("DELETE FROM social_launch_drafts");

    assert.equal((await mark(OUTSIDE, false, "Wrong coin")).body.changed, true);
    assert.deepEqual(await atoms(), [null, null]);
    const { rows } = await admin.query<{ action: string; reason: string }>("SELECT action, reason FROM social_operator_log ORDER BY acted_at");
    assert.deepEqual(rows, [
      { action: "coin.quantum.set", reason: "Jose: QCAT" },
      { action: "coin.quantum.set", reason: "again" },
      { action: "coin.quantum.clear", reason: "Wrong coin" },
    ]);
  } finally {
    await Promise.all([web.end(), replica.end(), admin.end()]);
    await database.drop();
  }
});
