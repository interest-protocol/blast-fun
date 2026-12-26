import assert from "node:assert/strict";
import test from "node:test";
import { createActivityStreamFixture } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";
import { readTraderProfiles } from "./trader-profiles.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test("twenty traders are one query that looks each wallet up by index among 10,000 linked ones", { skip: !databaseUrl }, async () => {
  const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
  try {
    const { now, admin, replica } = fixture;
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, privacy, sharing_since, onboarded_at)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'did:privy:crowd-' || n, 'crowd' || n, 'crowd' || n, 'public', to_timestamp($1), to_timestamp($1)
      FROM generate_series(1, 10000) n`, [now / 1000 - 3_600]);
    await admin.query(`INSERT INTO social_account_wallets (address, account_id, verified_at)
      SELECT '0x' || lpad(to_hex(n + 1000000), 64, '0'), ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, to_timestamp($1) FROM generate_series(1, 10000) n`, [now / 1000 - 3_600]);
    await admin.query(`INSERT INTO presale_embedded_wallets (address, privy_did, resolved_at)
      SELECT '0x' || lpad(to_hex(n + 1000000), 64, '0'), 'did:privy:crowd-' || n, to_timestamp($1) FROM generate_series(1, 10000) n`, [now / 1000 - 3_600]);
    await admin.query("ANALYZE");
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = { read: (sql: string, values: unknown[] = []) => { calls.push({ sql, values }); return replica.query(sql, values); } } as unknown as Parameters<typeof readTraderProfiles>[0];
    const ask = (count: number) => Array.from({ length: count }, (_, index) => ({ address: `0x${(1_000_001 + index * 487).toString(16).padStart(64, "0")}`, timestampMs: now }));
    const answers = await readTraderProfiles(db, ask(20));
    assert.equal(Object.values(answers).filter((profile) => profile?.callsign.startsWith("crowd")).length, 20);
    assert.equal(calls.length, 1, "one query, not one per trader");
    const [{ sql, values }] = calls as [typeof calls[number]];
    const { rows } = await replica.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, values);
    const plan = rows.map((row) => row["QUERY PLAN"]).join("\n");
    for (const table of ["social_account_wallets", "presale_embedded_wallets", "social_accounts"]) {
      assert.doesNotMatch(plan, new RegExp(`Seq Scan on (public\\.)?${table}\\b`), `${table} is read by index:\n${plan}`);
    }
  } finally { await fixture.close(); }
});
