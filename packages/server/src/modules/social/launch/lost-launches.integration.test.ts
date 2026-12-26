import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-sdk/deployments";
import type { Pool } from "pg";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { OperatorAuthenticator } from "@blast/server/modules/mission-control/operator/auth.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { LostLaunchRefusal, recoverLostLaunches, type LostLaunchTerminal } from "./lost-launches.ts";

/** The one-off recovery of launches lost before 0218, against a disposable database. */
const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const id = (tail: string) => `0x${tail.padStart(64, "0")}`;
const coinType = (tail: string) => `${id(tail)}::pip::PIP`;
const CREATOR = id("c1");
const DEPLOYMENT = { fingerprint: "a".repeat(64), launchpadOriginalPackageId: id("a1"), coreOriginalPackageId: id("a2") };
const ACCOUNT = uuid(0x901);
const TARGET = "db.example/blast";
const OPERATOR_ID = "ops.lost-launch-test";
const TOKEN = "lost-launch-integration-token-32-characters";
const TOKEN_HASH = createHash("sha256").update(TOKEN).digest("hex");
const operator = new OperatorAuthenticator({ operatorId: OPERATOR_ID, tokenHash: TOKEN_HASH }).authenticate(OPERATOR_ID, TOKEN);

async function withDatabase(run: (admin: Pool, url: string) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  try {
    await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at, privacy, sharing_since)
      VALUES ($1, 'did:privy:lost', 'lost_one', now(), now(), 'public', now())`, [ACCOUNT]);
    await run(admin, database.url);
  } finally {
    await admin.end();
    await database.drop();
  }
}

type Seed = Readonly<{ coin: string; launches?: readonly string[]; launcher?: string; plan?: object; published?: string; subject?: string; postQuantum?: boolean }>;

async function seed(admin: Pool, tag: number, input: Seed): Promise<string> {
  const draftId = uuid(tag);
  const plan = { deployment_fingerprint: DEPLOYMENT.fingerprint, launchpad_original_package_id: DEPLOYMENT.launchpadOriginalPackageId, core_original_package_id: DEPLOYMENT.coreOriginalPackageId, ...input.plan };
  const publication = { creator: CREATOR, fee: "wallet", ...(input.postQuantum ? { postQuantum: { worker: id("f1"), fee_mist: "1" } } : {}), steps: { publish_coin: { digest: "1".repeat(43), plan } } };
  await admin.query(`INSERT INTO social_launch_drafts (draft_id, account_id, version, body, coin_type, publication, published_launch_id, published_at, creator_x_subject, creator_x_commitment)
    VALUES ($1, $2, 3, '{"symbol":"PIP"}', $3, $4::jsonb, $5, CASE WHEN $5::text IS NULL THEN NULL ELSE now() END, $6, CASE WHEN $6::text IS NULL THEN NULL ELSE decode(repeat('01', 32), 'hex') END)`,
  [draftId, ACCOUNT, input.coin, JSON.stringify(publication), input.published ?? null, input.subject ?? null]);
  await admin.query(`INSERT INTO coins (coin_type, decimals, launcher, created_checkpoint, created_at_ms) VALUES ($1, 9, $2, 1, 1) ON CONFLICT DO NOTHING`, [input.coin, input.launcher ?? CREATOR]);
  for (const launch of input.launches ?? []) {
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      VALUES ('blast_curve:' || $1, 'blast_curve', $2, '0x2::sui::SUI', 'live', 1, 1) ON CONFLICT DO NOTHING`, [launch, input.coin]);
  }
  return draftId;
}

const rowsOf = async (admin: Pool) => (await admin.query("SELECT to_jsonb(d) AS row FROM social_launch_drafts d ORDER BY draft_id")).rows;
const logOf = async (admin: Pool) => (await admin.query("SELECT operator_id, action, target, after FROM social_operator_log ORDER BY target")).rows;

async function recover(admin: Pool, execute: boolean, terminal: LostLaunchTerminal) {
  const lines: string[] = [];
  const result = await recoverLostLaunches({ pool: admin, target: TARGET, deployment: DEPLOYMENT, operator, execute, terminal, print: (text) => void lines.push(text) });
  return { lines, result };
}
const typing = (answer: string, during: () => Promise<unknown> = async () => {}): LostLaunchTerminal => ({ interactive: true, ask: async () => {
  await during();
  return answer;
} });
const silent: LostLaunchTerminal = { interactive: false, ask: async () => assert.fail("nothing to ask without --execute") };

test("a lost launch is listed without a write, and attached only by its typed confirmation", { skip }, () =>
  withDatabase(async (admin) => {
    const lost = await seed(admin, 0x910, { coin: coinType("10"), launches: [id("110")] });
    const raced = await seed(admin, 0x911, { coin: coinType("11"), launches: [id("111")] });
    const before = await rowsOf(admin);
    const why = "the only launch of its coin, by its creator on this deployment; first buy shown is unverified";

    const dry = await recover(admin, false, silent);
    assert.deepEqual(dry.lines, [
      `${lost}  ${coinType("10")}  would attach ${id("110")}: ${why}`,
      `${raced}  ${coinType("11")}  would attach ${id("111")}: ${why}`,
      `${TARGET}: 2 unfinished drafts with a coin, 2 to attach, 0 skipped.`,
      "Nothing was written.",
    ]);
    for (const terminal of [silent, typing(""), typing("yes"), typing(`attach 1 drafts in ${TARGET}`), typing("attach 2 drafts in other/blast")]) {
      await assert.rejects(recover(admin, true, terminal), LostLaunchRefusal);
    }
    assert.deepEqual([await rowsOf(admin), await logOf(admin)], [before, []]);

    // One coin reads as another wallet's between the list and the confirmation: its draft is judged again under its lock.
    const { lines, result } = await recover(admin, true, typing(`attach 2 drafts in ${TARGET}`, () =>
      admin.query("UPDATE coins SET launcher = $2 WHERE coin_type = $1", [coinType("11"), id("bad")])));
    assert.deepEqual(result, { matched: 2, attached: 1, skipped: 1 });
    assert.deepEqual(lines.slice(3), [
      `${lost}  ${coinType("10")}  attached ${id("110")}: ${why}`,
      `${raced}  ${coinType("11")}  skip: its coin was launched by another wallet`,
      `${TARGET}: 1 attached, 1 skipped.`,
    ]);
    const { rows } = await admin.query("SELECT draft_id::text, version, published_launch_id FROM social_launch_drafts ORDER BY draft_id");
    assert.deepEqual(rows, [{ draft_id: lost, version: 3, published_launch_id: id("110") }, { draft_id: raced, version: 3, published_launch_id: null }]);
    assert.deepEqual(await logOf(admin), [{ operator_id: OPERATOR_ID, action: "launch.recover_lost", target: lost, after: { published_launch_id: id("110"), note: "first buy shown is unverified" } }]);
  }));

test("a draft with no certain launch of its own is skipped with the reason", { skip }, () =>
  withDatabase(async (admin) => {
    const holder = await seed(admin, 0x920, { coin: coinType("20"), launches: [id("120")], published: id("120") });
    const expected = new Map<string, string>();
    const add = async (tag: number, reason: string, input: Seed) => void expected.set(await seed(admin, tag, input), reason);
    await add(0x921, `its launch is already attached to draft ${holder}`, { coin: coinType("20") });
    await add(0x922, "its coin was launched by another wallet", { coin: coinType("22"), launches: [id("122")], launcher: id("bad") });
    await add(0x923, "its coin was published for another deployment", { coin: coinType("23"), launches: [id("123")], plan: { deployment_fingerprint: "b".repeat(64) } });
    await add(0x924, "its coin was published for another deployment", { coin: coinType("24"), launches: [id("124")], plan: { deployment_fingerprint: undefined } });
    await add(0x925, "ambiguous: its coin has 2 launches", { coin: coinType("25"), launches: [id("125"), id("225")] });
    await add(0x926, "ambiguous: another draft holds its coin", { coin: coinType("26"), launches: [id("126")] });
    await add(0x927, "ambiguous: another draft holds its coin", { coin: coinType("26") });
    await add(0x929, "an X recipient or post-quantum launch is verified by its own creation", { coin: coinType("29"), launches: [id("129")], subject: "1893456789012345679" });
    await add(0x92a, "an X recipient or post-quantum launch is verified by its own creation", { coin: coinType("2a"), launches: [id("12a")], postQuantum: true });
    const unlaunched = [await seed(admin, 0x928, { coin: coinType("28") }), await seed(admin, 0x92b, { coin: coinType("2b") })];
    const before = await rowsOf(admin);
    const { lines, result } = await recover(admin, true, typing("unused"));
    assert.deepEqual(lines.slice(expected.size), [
      "2 drafts skipped: its coin has no indexed launch.",
      `${TARGET}: ${expected.size + 2} unfinished drafts with a coin, 0 to attach, ${expected.size + 2} skipped.`,
      "Nothing was written.",
    ]);
    assert.equal(lines.some((text) => unlaunched.some((draftId) => text.includes(draftId))), false, "drafts not launched yet are only counted");
    for (const [draftId, reason] of expected) assert.equal(lines.find((text) => text.startsWith(draftId))?.split("  ")[2], `skip: ${reason}`);
    assert.deepEqual(result, { matched: 0, attached: 0, skipped: expected.size + 2 });
    assert.deepEqual([await rowsOf(admin), await logOf(admin)], [before, []]);
  }));

test("the command lists by default, refuses --execute without a terminal, and prints no connection", { skip }, () =>
  withDatabase(async (admin, url) => {
    const deployment = BLAST_DEPLOYMENTS.mainnet!;
    const draftId = await seed(admin, 0x930, { coin: coinType("30"), launches: [id("130")], plan: {
      deployment_fingerprint: deploymentFingerprint(deployment), launchpad_original_package_id: deployment.packages.launchpad.originalPackageId, core_original_package_id: deployment.packages.core.originalPackageId,
    } });
    const before = await rowsOf(admin);
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH, DATABASE_URL: url, BLAST_NETWORK: "mainnet", BLAST_DEPLOYMENT_FINGERPRINT: deploymentFingerprint(deployment),
      MISSION_CONTROL_OPERATOR_ALLOWED_ID: OPERATOR_ID, MISSION_CONTROL_OPERATOR_TOKEN_SHA256: TOKEN_HASH, BLAST_OPERATOR_ID: OPERATOR_ID, BLAST_OPERATOR_TOKEN: TOKEN };
    const cli = async (args: readonly string[], extra: NodeJS.ProcessEnv = {}) => {
      const run = promisify(execFile)("npm", ["run", "--silent", "social:recover-lost-launches", "--", ...args], { cwd: fileURLToPath(new URL("../../../../", import.meta.url)), env: { ...env, ...extra } });
      run.child.stdin?.end(`attach 1 drafts in ${new URL(url).host}${new URL(url).pathname}\n`);
      return run.then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), (error: { code: number; stdout: string; stderr: string }) => error);
    };
    const dry = await cli([]);
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, new RegExp(`^${draftId}  .*would attach ${id("130")}`));
    const refused = await cli(["--execute"]);
    assert.deepEqual([refused.code, refused.stdout], [1, ""]);
    assert.match(refused.stderr, /needs a terminal/);
    assert.equal((await cli(["--exceute"])).code, 1);
    assert.equal((await cli([], { BLAST_OPERATOR_TOKEN: "wrong-token-that-is-long-enough-to-check" })).code, 1);
    const unreachable = await cli([], { DATABASE_URL: "postgresql://someone:hunter2secret@127.0.0.1:1/none" });
    assert.equal(unreachable.code, 1);
    assert.match(unreachable.stderr, /The recovery is unavailable\. /, "an outage has no Postgres code");

    // A role without the projection's grant is told apart from an outage by its code alone.
    await admin.query("REVOKE USAGE ON SCHEMA chain_read_v1 FROM blast_web");
    const denied = await cli([], { DATABASE_URL: urlAs(url, "blast_web") });
    assert.deepEqual([denied.code, denied.stdout, denied.stderr.trim()], [1, "", "The recovery is unavailable (Postgres 42501). Run the dry run again to see what is left."]);

    // The dry run's transaction is READ ONLY: a projection that writes when it is read is refused by the database.
    await admin.query(`CREATE TABLE lost_probe (launcher TEXT);
      CREATE FUNCTION lost_probe(launcher TEXT) RETURNS TEXT LANGUAGE sql VOLATILE AS 'INSERT INTO lost_probe VALUES ($1) RETURNING launcher';
      ALTER VIEW chain_read_v1.coins RENAME TO indexed_coins;
      CREATE VIEW chain_read_v1.coins AS SELECT coin_type, public.lost_probe(launcher) AS launcher FROM chain_read_v1.indexed_coins`);
    const writing = await cli([]);
    assert.deepEqual([writing.code, writing.stdout], [1, ""]);
    assert.match(writing.stderr, /\(Postgres 25006\)/);
    assert.equal((await admin.query("SELECT 1 FROM lost_probe")).rowCount, 0);
    for (const { stdout, stderr } of [dry, refused, unreachable, denied, writing]) assert.doesNotMatch(stdout + stderr, /hunter2secret|postgres(ql)?:\/\/|disposable-test|lost-launch-integration-token/);
    assert.deepEqual([await rowsOf(admin), await logOf(admin)], [before, []]);
  }));
