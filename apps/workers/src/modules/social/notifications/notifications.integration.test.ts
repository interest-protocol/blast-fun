import { testClient } from "../../../../../../packages/core/test/fixtures/lib/web-security/client-address.ts";
import { seedSocialCheckpoint, withSocialCoverage } from "../../../../test/fixtures/modules/social/worker/shared-evidence-fixture.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { seedChainRead, type ChainActivityRow, type ChainPresaleRow } from "../../../../../../packages/core/test/fixtures/modules/database/chain-read-rows.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { FIXTURE_NETWORK, FIXTURE_FINGERPRINT, advanceWatermark, urlAs } from "../../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import type { SocialNotificationPage } from "@blast/core/modules/social/contracts/notifications.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { createSocialAlerts } from "#workers/modules/social/worker/alerts.ts";
import { createSocialWorker, type SocialWorker } from "../worker/runtime.ts";
import { notificationSteps } from "#workers/modules/social/notifications/generate.ts";
import { SLOT_MAX } from "#workers/modules/social/worker/steps.ts";
import { createSocialNotificationRoutes } from "@blast/server/modules/social/notifications/route.ts";
import { hex, uuid } from "../../../../../../packages/core/test/kit.ts";

/**
 * UI-13 notifications end to end on a disposable database: the generator
 * steps on the social worker runtime as `blast_watcher` over the fixture
 * `chain_read_v1` views (idempotent, watermark-bounded, preference-aware,
 * fanned out on write), then the routes as `blast_web` with a real Privy
 * token verifier and the Postgres rate limiter.
 *
 * V2 events only (Jose, 2026-12-11): a buy on a Blast curve by somebody the
 * reader follows, and a curve graduating. The presale rows written before V2
 * are also covered here, by the one thing that must still be true of them —
 * no reader ever sees one again.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-notifications-app";
const PEPPER = "social-notifications-fixture-pepper-0123456789";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const verificationKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
const validator = createSocialValidator();
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000 };
const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.now();

/** Two Blast curve coins: their curve pool's id is the launch, and the coin's page. */
const L1 = hex("1a0c4");
const L2 = hex("2b1d5");
const C1 = `${hex("c1")}::meridian::MRDN`;
const C2 = `${hex("c2")}::sable::SABL`;
const QUOTE = `${hex("dc")}::usdc::USDC`;
/** The deployment's launchpad package, whose creator events count; another package's never do. */
const LAUNCHPAD = hex("1a7");
/** A sale from before V2, for the rows whose kind is no longer written. */
const OLD_SALE = hex("e1d1a");

const ACCOUNTS = {
  kai: { id: uuid(1), did: "did:privy:notify-kai", callsign: "kaimoreno", name: "Kai Moreno", wallet: hex("a1") },
  mira: { id: uuid(2), did: "did:privy:notify-mira", callsign: "mirachen", name: "Mira Chen", wallet: hex("a2") },
  hidden: { id: uuid(3), did: "did:privy:notify-hidden", callsign: "hidden_one", name: "Hidden One", wallet: hex("a3") },
  nadia: { id: uuid(4), did: "did:privy:notify-nadia", callsign: "nadia", name: "Nadia Petrova", wallet: hex("a4") },
  bob: { id: uuid(5), did: "did:privy:notify-bob", callsign: "bob_b", name: "Bob", wallet: hex("a5") },
} as const;

function token(did: string): string {
  const now = Math.floor(Date.now() / 1_000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: now + 3_600, iat: now - 60, iss: "privy.io", sid: "s-1", sub: did });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

let slot = 0;
/** A buy on a curve coin, in the market pipeline's total order. */
function buy(checkpoint: number, actor: string, fields: Partial<ChainActivityRow> = {}): ChainActivityRow {
  slot += 1;
  return {
    checkpoint, tx_slot: slot, event_slot: 0, part: 0, timestamp_ms: NOW - 2 * HOUR + (checkpoint - 1_000) * 60_000,
    digest: `Nt${slot}`.padEnd(44, "1"), kind: "trade_buy", product: "launchpad", actor, tx_sender: actor, presale_id: null,
    coin_type: C1, quote_type: QUOTE, quote_amount: "100000000", coin_amount: "1000000000", quote_refund: null,
    usd_value: "100", usd_price_as_of_ms: null, venue: "blast_curve", participants_after: null, total_commitments_after: null,
    ...fields,
  };
}
const activityId = (row: ChainActivityRow) => `${row.checkpoint}:${row.tx_slot}:${row.event_slot}:${row.part}`;

type Fixture = Readonly<{
  admin: Pool;
  watcher: Pool;
  web: Pool;
  worker: () => SocialWorker;
  routes: ReturnType<typeof createSocialNotificationRoutes>;
  logs: Array<Record<string, unknown>>;
}>;

/** A coin on its curve, as blast-infra indexes it: the coin's metadata and its curve pool. */
async function seedCurveCoin(admin: Pool, coinType: string, launchId: string, name: string, symbol: string): Promise<void> {
  await admin.query(
    `INSERT INTO coins (coin_type, decimals, launcher, creator, metadata, pool_key, created_checkpoint, created_at_ms)
     VALUES ($1, 9, $2, $2, $3::jsonb, $4, 900, $5)`,
    [coinType, hex("de"), JSON.stringify({ name, symbol, description: "", icon_url: `https://cdn.blast.fun/${symbol.toLowerCase()}.png` }),
      `blast_curve:${launchId}`, NOW - 7 * DAY],
  );
  await admin.query(
    `INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
     VALUES ($1, 'blast_curve', $2, $3, 'live', 900, $4)`,
    [`blast_curve:${launchId}`, coinType, QUOTE, NOW - 7 * DAY],
  );
}

/**
 * The coin graduating: a pool that is not its curve, first seen at
 * `checkpoint`. `atMs` is when the pool was created, which the row's event
 * time takes; it is a separate argument because the pool reader can reach an
 * older graduation after newer buys were already notified.
 */
function seedGraduation(admin: Pool, coinType: string, checkpoint: number, atMs = NOW - HOUR): Promise<unknown> {
  return admin.query(
    `INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
     VALUES ($1, 'bluefin', $2, $3, 'live', $4, $5)`,
    [`bluefin:${hex("b00")}`, coinType, QUOTE, checkpoint, atMs],
  );
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const watcher = createRuntimePool(urlAs(database.url, "blast_watcher"), POOL, "notify-watcher-test");
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "notify-web-test");
  const logs: Array<Record<string, unknown>> = [];
  try {
    for (const account of Object.values(ACCOUNTS)) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_handle, onboarding_shown_at, onboarded_at, privacy, sharing_since)
         VALUES ($1, $2, $3, $4, $5, now(), now(), $6, $7)`,
        [account.id, account.did, account.callsign, account.name, account === ACCOUNTS.mira ? "mirachen" : null,
          account === ACCOUNTS.hidden ? "private" : "public", account === ACCOUNTS.hidden ? null : new Date(NOW - 30 * DAY)],
      );
      await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'external', $3)", [
        account.wallet, account.id, new Date(NOW - 60 * DAY),
      ]);
    }
    const follow = (follower: string, target: string) =>
      admin.query("INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1, 'account', $2, 'user')", [follower, target]);
    await follow(ACCOUNTS.kai.id, ACCOUNTS.mira.id);
    await follow(ACCOUNTS.kai.id, ACCOUNTS.hidden.id);
    await follow(ACCOUNTS.nadia.id, ACCOUNTS.mira.id);
    // Nadia turned "People you follow" and the graduation switch off.
    await admin.query("INSERT INTO social_notification_preferences (account_id, people_you_follow, funded) VALUES ($1, false, false)", [ACCOUNTS.nadia.id]);
    // The chain views this fixture lacks, as blast-infra shapes them and grants them to blast_watcher: utility vesting.
    await admin.query(`CREATE TABLE vesting_rows (schedule_id text, coin_type text, beneficiary text, creator text, total numeric,
        coin_decimals smallint, created_checkpoint bigint, created_timestamp_ms bigint, created_digest text);
      CREATE VIEW chain_read_v1.utility_vesting_schedules AS SELECT * FROM vesting_rows;
      CREATE TABLE vesting_event_rows (checkpoint bigint, tx_slot bigint, event_slot bigint, schedule_id text, kind text,
        timestamp_ms bigint, digest text, payload jsonb);
      CREATE VIEW chain_read_v1.utility_vesting_events AS SELECT * FROM vesting_event_rows;
      GRANT SELECT ON chain_read_v1.utility_vesting_schedules, chain_read_v1.utility_vesting_events TO blast_watcher`);
    await seedCurveCoin(admin, C1, L1, "Meridian", "MRDN");
    await seedCurveCoin(admin, C2, L2, "Sable", "SABL");
    // The market pipeline starts at checkpoint 1,000, two hours behind.
    await admin.query(advanceWatermark(1_000, 2 * HOUR, "market"));
    const accounts = new PostgresSocialAccounts(() => web);
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: createPrivyTokenVerifier({ appId: APP_ID, verificationKey }),
      limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: PEPPER }),
      accounts,
      primary: () => web,
    });
    const log = (metric: string, fields: Record<string, unknown> = {}) => void logs.push({ metric, ...fields });
    let holder = 0;
    const worker = () => {
      holder += 1;
      return withSocialCoverage(createSocialWorker({
        selection: { network: FIXTURE_NETWORK, deployment: FIXTURE_FINGERPRINT },
        pool: watcher,
        steps: notificationSteps({ batchSize: 2, retentionDays: 90, launchpadPackage: LAUNCHPAD, network: FIXTURE_NETWORK, notifyTransfers: true }),
        config: { intervalMs: 50, maxBackoffMs: 400, leaseTtlMs: 5_000 },
        holder: `00000000-0000-4000-8000-${holder.toString(16).padStart(12, "0")}`,
        log,
        alerts: createSocialAlerts({ webhookUrl: null, log }),
      }), admin);
    };
    await run({ admin, watcher, web, worker, routes: createSocialNotificationRoutes({ kit }), logs });
  } finally {
    await Promise.all([watcher.end(), web.end()]);
    await admin.end();
    await database.drop();
  }
}

type Stored = { account_id: string; kind: string; source_key: string; data: Record<string, unknown> };

async function stored(admin: Pool): Promise<Stored[]> {
  const { rows } = await admin.query<Stored>("SELECT account_id::text, kind, source_key, data FROM social_notifications ORDER BY source_key, account_id");
  return rows;
}

const who = (id: string) =>
  id === ACCOUNTS.kai.id ? "kai" : id === ACCOUNTS.bob.id ? "bob" : id === ACCOUNTS.nadia.id ? "nadia" : id === ACCOUNTS.mira.id ? "mira" : id;
const keysOf = (rows: readonly Stored[]) => rows.map((row) => `${who(row.account_id)}|${row.source_key}`).sort();

/** Runs passes until one writes nothing (each pass reads at most `batchSize` buys). */
async function drain(worker: SocialWorker): Promise<number> {
  let total = 0;
  for (let index = 0; index < 20; index += 1) {
    const report = await worker.runPass();
    assert.equal(report.outcome, "ok");
    total += report.counts.notifications_written;
    if (report.counts.notifications_written === 0 && index > 0) return total;
  }
  return total;
}

function request(did: string | null, path: string, method = "GET"): Request {
  return new Request(`${ORIGIN}${path}`, { method, headers: did ? { authorization: `Bearer ${token(did)}` } : {} });
}

async function json<Body>(response: Response, schema: "notification-page" | "notification-unread-response" | "notification-unread-newest-response" | "error", status = 200): Promise<Body> {
  const body: unknown = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.deepEqual(validator.validate(schema, body).errors, []);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return body as Body;
}

test("a buy on a curve reaches the buyer's followers once, inside the watermark, by preference", { skip }, () =>
  withDatabase(async ({ admin, worker }) => {
    await seedChainRead(admin, { activity: [buy(990, ACCOUNTS.mira.wallet)] });
    // A presale row from before V2: retention owns it, and nothing here writes its kind again.
    await admin.query(
      `INSERT INTO social_notifications (account_id, kind, source_key, presale_id, occurred_at_ms, data)
       VALUES ($1, 'funded', 'funded:old', $2, $3, '{}')`,
      [ACCOUNTS.kai.id, OLD_SALE, NOW - 100 * DAY],
    );
    const first = worker();
    // The first pass starts every cursor at the watermark: history is not notified.
    const opening = await first.runPass();
    assert.equal(opening.counts.notifications_written, 0);
    assert.equal(opening.counts.notifications_deleted, 1);

    const miraBig = buy(1_001, ACCOUNTS.mira.wallet, { usd_value: "2000.4", quote_amount: "2000000000" });
    // A private account is never named, so its buys reach nobody.
    const hidden = buy(1_002, ACCOUNTS.hidden.wallet);
    // Nobody follows Bob.
    const unfollowed = buy(1_003, ACCOUNTS.bob.wallet);
    const miraAgain = buy(1_004, ACCOUNTS.mira.wallet, { coin_type: C2 });
    const beyond = buy(1_100, ACCOUNTS.mira.wallet);
    await seedChainRead(admin, { activity: [miraBig, hidden, unfollowed, miraAgain, beyond] });
    // The watermark moves to 1,050: buys at 1,001 to 1,004 are visible, 1,100 is not.
    await admin.query(advanceWatermark(1_050, 0, "market"));

    await first.runPass();
    await drain(first);
    // Kai follows Mira and the private account; Nadia follows Mira with the switch off.
    assert.deepEqual(keysOf(await stored(admin)), [
      `kai|follow:${activityId(miraBig)}`,
      `kai|follow:${activityId(miraAgain)}`,
    ]);
    const rows = await stored(admin);
    assert.deepEqual(rows.find((row) => row.source_key === `follow:${activityId(miraBig)}`)?.data, { usd: "2000" });
    // Each row names the launch its buy was on, which is the coin's page.
    const { rows: launches } = await admin.query<{ source_key: string; launch_id: string }>(
      "SELECT source_key, launch_id FROM social_notifications WHERE kind = 'follow' ORDER BY source_key");
    assert.deepEqual(launches.map((row) => row.launch_id).sort(), [L1, L2].sort());

    // A replay: the cursor goes back to the watermark while the rows stay, so
    // the next worker reads the same buys again and the conflict key is what
    // keeps them from landing twice. Rewinding the cursor is the point — a
    // second worker starting where the first stopped would write nothing
    // whether or not the insert handled duplicates.
    const second = worker();
    await first.release();
    await admin.query(
      "UPDATE social_worker_state SET value = jsonb_build_object('c', 1000, 't', 0, 'e', 0, 'p', 0, 'ts', $1::bigint) WHERE name = 'notify-curve-buys'",
      [NOW - 3 * HOUR],
    );
    assert.equal(await drain(second), 0, "the same buys again write no second row");
    assert.deepEqual(keysOf(await stored(admin)), [
      `kai|follow:${activityId(miraBig)}`,
      `kai|follow:${activityId(miraAgain)}`,
    ]);
    await second.release();
  }));

test("a venue buy still reaches followers, a dust buy does not, and a u32 slot on the batch edge never wedges the step", { skip }, () =>
  withDatabase(async ({ admin, worker }) => {
    const w = worker();
    await w.runPass();
    // A DEX buy of the same coin, at the slot blast-infra uses for a row that
    // holds no event position. Casting that slot to `int4` would raise
    // "integer out of range" on this pass and on every pass after it, so a
    // step that let one through would never recover.
    const offCurve = buy(1_001, ACCOUNTS.mira.wallet, { venue: "bluefin", tx_slot: SLOT_MAX, event_slot: SLOT_MAX, part: SLOT_MAX });
    // Under a cent: Home's lists hide it, so it wakes nobody either.
    const dust = buy(1_002, ACCOUNTS.mira.wallet, { usd_value: "0.004", quote_amount: "4000" });
    const real = buy(1_003, ACCOUNTS.mira.wallet, { usd_value: "25" });
    await seedChainRead(admin, { activity: [offCurve, dust, real] });
    await admin.query(advanceWatermark(1_050, 0, "market"));
    await drain(w);

    // The venue buy and the real curve buy reach Kai; the dust does not, and the step still runs.
    assert.deepEqual(keysOf(await stored(admin)), [`kai|follow:${activityId(offCurve)}`, `kai|follow:${activityId(real)}`].sort());
    assert.deepEqual((await stored(admin)).find((row) => row.source_key === `follow:${activityId(offCurve)}`)?.data, { usd: "100", dex: true });
    const after = await w.runPass();
    assert.equal(after.outcome, "ok", "the step survives the u32 slot rather than wedging");
    await w.release();
  }));

test("a curve graduating reaches everyone who bought it, once, by preference", { skip }, () =>
  withDatabase(async ({ admin, worker }) => {
    const w = worker();
    await w.runPass();
    // Kai, Nadia and Bob all bought Meridian on its curve; nobody bought Sable.
    await seedChainRead(admin, {
      activity: [
        buy(1_001, ACCOUNTS.kai.wallet),
        buy(1_002, ACCOUNTS.nadia.wallet),
        buy(1_003, ACCOUNTS.bob.wallet),
      ],
    });
    await seedGraduation(admin, C1, 1_010);
    await admin.query(advanceWatermark(1_050, 0, "market"));
    await drain(w);

    const graduations = (await stored(admin)).filter((row) => row.kind === "graduated");
    // Nadia turned the switch off; Sable never graduated.
    assert.deepEqual(keysOf(graduations), [`bob|graduated:${L1}`, `kai|graduated:${L1}`]);

    // A second pool for the same coin is the same news, so it is never sent twice.
    await admin.query(
      `INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
       VALUES ($1, 'cetus', $2, $3, 'live', 1060, $4)`,
      [`cetus:${hex("ce7")}`, C1, QUOTE, NOW],
    );
    await admin.query(advanceWatermark(1_100, 0, "market"));
    await drain(w);
    assert.deepEqual(keysOf((await stored(admin)).filter((row) => row.kind === "graduated")), [`bob|graduated:${L1}`, `kai|graduated:${L1}`]);
    await w.release();
  }));

test("following a coin and its dev: each event reaches each follower once, and what a stranger does is not the coin's news", { skip }, () =>
  withDatabase(async ({ admin, routes, worker }) => {
    const { kai, mira, bob, nadia } = ACCOUNTS;
    const stranger = hex("ff");
    // Mira launched Meridian, so she is its dev. Kai follows Mira and starred
    // Meridian; Bob starred it; Mira starred her own coin; Nadia follows Mira
    // with the switch off.
    await admin.query("UPDATE coins SET launcher = $1, creator = NULL WHERE coin_type = $2", [mira.wallet, C1]);
    for (const account of [kai, bob, mira]) {
      await admin.query("INSERT INTO social_watchlist (account_id, presale_id) VALUES ($1, $2)", [account.id, C1]);
    }
    // Vesting and the receipts are their own projections, both covering checkpoint 1,000 to begin with.
    await admin.query(`INSERT INTO watermarks SELECT 'vesting', epoch_hi_inclusive, checkpoint_hi_inclusive, tx_hi,
        timestamp_ms_hi_inclusive, 0, pruner_timestamp, pruner_hi, chain_id FROM watermarks WHERE pipeline = 'market'`);
    await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_coverage (coin_type, first_checkpoint, through_checkpoint) VALUES ($1, 0, 1000)", [C1]);
    const w = worker();
    await w.runPass();

    const at = (checkpoint: number) => NOW - 2 * HOUR + (checkpoint - 1_000) * 60_000;
    const devSell = buy(1_001, mira.wallet, { kind: "trade_sell" });
    // A stranger trading the coin, and a follower trading it, are nobody's news.
    const strangerBuy = buy(1_002, stranger);
    const kaiBuy = buy(1_003, kai.wallet);
    // Mira is not Sable's dev: only her followers hear of it.
    const miraOther = buy(1_004, mira.wallet, { coin_type: C2 });
    await seedChainRead(admin, {
      activity: [devSell, strangerBuy, kaiBuy, miraOther],
      coin_metadata: [{ coin_type: QUOTE, name: "USD Coin", symbol: "USDC", description: null, icon_url: null, decimals: 6 }],
    });
    // A stranger locks Meridian in vesting for Mira (not the coin's news: anybody could vest dust), and Mira claims from it.
    const schedule = hex("5c4ed");
    await admin.query("INSERT INTO vesting_rows VALUES ($1, $2, $3, $4, 1000000000, 9, 1010, $5, 'VestDigest')", [schedule, C1, mira.wallet, stranger, at(1_010)]);
    await admin.query(`INSERT INTO vesting_event_rows VALUES (1020, 3, 0, $1, 'claimed', $2, 'ClaimDigest',
      jsonb_build_object('beneficiary', $3::text, 'amount', '250000000', 'released', '250000000'))`, [schedule, at(1_020), mira.wallet]);
    // Mira claims the curve fees and then the creator caps; both name the coin
    // only as their first type argument. A look-alike package's event of the
    // same name never counts.
    const feesBcs = (quoteAtoms: bigint) => {
      const bytes = Buffer.alloc(48);
      Buffer.from(L1.slice(2), "hex").copy(bytes, 0);
      bytes.writeBigUInt64LE(0n, 32);
      bytes.writeBigUInt64LE(quoteAtoms, 40);
      return bytes.toString("base64");
    };
    const evidence = (digest: string, checkpoint: number, sender: string, events: readonly object[]) =>
      admin.query(`INSERT INTO blast_infra_fixture.transaction_evidence (digest, checkpoint, timestamp_ms, sender, success, events)
        VALUES ($1, $2, $3, $4, true, $5::jsonb)`, [digest, checkpoint, at(checkpoint), sender, JSON.stringify(events)]);
    await seedSocialCheckpoint(admin, 1_030, at(1_030));
    await seedSocialCheckpoint(admin, 1_040, at(1_040));
    await evidence("FeeDigest", 1_030, mira.wallet, [
      { eventType: `${LAUNCHPAD}::events::CreatorFeesClaimed<${C1}, ${QUOTE}>`, bcs: feesBcs(5_000_000_000n) },
      { eventType: `${hex("bad")}::events::CreatorFeesClaimed<${C1}, ${QUOTE}>`, bcs: feesBcs(1n) },
    ]);
    await evidence("CapsDigest", 1_040, mira.wallet, [{ eventType: `${LAUNCHPAD}::events::CreatorCapsClaimed<${C1}, ${QUOTE}>`, bcs: "" }]);
    // Mira airdrops Meridian to three wallets with `send_funds` (address
    // balances: no counterparty, as blast-infra records it). Bob sends some to
    // one wallet natively and a stranger airdrops it: nobody's news.
    const movement = (owner: string, digest: string, counterparty: string | null, received: bigint, sent: bigint) =>
      admin.query(`INSERT INTO blast_infra_fixture.pnl_receipt_movements
        (owner, coin_type, checkpoint, tx_slot, timestamp_ms, digest, counterparty, received, sent, custody_ambiguous)
        VALUES ($1, $2, 1045, 1, $3, $4, $5, $6, $7, $8)`, [owner, C1, at(1_045), digest, counterparty, received, sent, counterparty === null]);
    await movement(mira.wallet, "DropDigest", null, 0n, 3_000_000_000n);
    for (const recipient of [hex("e1"), hex("e2"), hex("e3")]) await movement(recipient, "DropDigest", null, 1_000_000_000n, 0n);
    await movement(bob.wallet, "SendDigest", hex("e4"), 0n, 1_000_000_000n);
    await movement(hex("e4"), "SendDigest", bob.wallet, 1_000_000_000n, 0n);
    await movement(stranger, "StrangerDrop", null, 0n, 2n);
    for (const recipient of [hex("e5"), hex("e6")]) await movement(recipient, "StrangerDrop", null, 1n, 0n);
    // Mira deposits Meridian into a pool that pays a fee to an address: only the fee reached a wallet, so not a transfer.
    await movement(mira.wallet, "DepositDigest", null, 0n, 1_000_000_000n);
    await movement(hex("fee"), "DepositDigest", null, 3_000_000n, 0n);
    await admin.query(advanceWatermark(1_050, 0, "market"));
    await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive = 1050 WHERE pipeline = 'vesting'");
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_coverage SET through_checkpoint = 1050");
    await drain(w);

    const events = [
      `follow:${activityId(devSell)}`, "vest_claim:1020:3:0", `creator_fees:FeeDigest:${L1}`,
      `creator_caps:CapsDigest:${L1}`, `airdrop:DropDigest:${L1}`,
    ];
    // Kai follows Mira and the coin, and hears of each event once; Bob hears the coin's news;
    // Mira never hears of her own actions; Nadia's switch is off; the stranger's vesting and airdrop reach nobody.
    const rows = await stored(admin);
    assert.deepEqual(keysOf(rows), [
      ...events.flatMap((event) => [`kai|${event}`, `bob|${event}`]),
      `kai|follow:${activityId(miraOther)}`,
    ].sort());
    assert.equal(rows.some((row) => row.account_id === nadia.id || row.account_id === mira.id), false);

    // A replay of every range writes nothing new.
    await admin.query("UPDATE social_worker_state SET value = jsonb_build_object('c', 1000) WHERE name IN ('notify-launch-actions', 'notify-vesting', 'notify-transfers')");
    assert.equal(await drain(w), 0);
    await w.release();

    const page = await json<SocialNotificationPage>(await routes.page.GET(request(bob.did, "/api/social/me/notifications"), testClient()), "notification-page");
    assert.deepEqual(page.items.map((item) => [item.title, item.sub]), [
      ["Mira airdropped 3 MRDN to 3 wallets", "Meridian’s dev"],
      ["Mira claimed the creator caps of Meridian", "Meridian’s dev"],
      ["Mira claimed 5,000 USDC in creator fees from Meridian", "Meridian’s dev"],
      ["Mira claimed 0.25 MRDN from vesting", "Meridian’s dev"],
      ["Mira sold $100 of Meridian", "Meridian’s dev"],
    ]);
    assert.ok(page.items.every((item) => item.kind === "follow" && item.href === `/coin/${L1}`));
  }));

test("the routes page, count and mark read the caller's own live notifications only", { skip }, () =>
  withDatabase(async ({ admin, routes, worker }) => {
    const w = worker();
    await w.runPass();
    const miraBig = buy(1_001, ACCOUNTS.mira.wallet, { usd_value: "2000", quote_amount: "2000000000" });
    // Kai and Bob both bought it, so the graduation reaches them both; only Kai follows Mira.
    await seedChainRead(admin, { activity: [miraBig, buy(1_002, ACCOUNTS.kai.wallet), buy(1_003, ACCOUNTS.bob.wallet)] });
    // A graduation the pool reader reaches late: it happened before these
    // buys, so its row lands last and carries the highest id with the oldest
    // event time. That is the order the read rule has to survive.
    await seedGraduation(admin, C1, 1_010, NOW - 5 * HOUR);
    await admin.query(
      "INSERT INTO social_whys (why_id, entry_id, author_account_id, text) VALUES ($1, $2, $3, 'Been using their app for months')",
      [uuid(0x77), `a:${activityId(miraBig)}`, ACCOUNTS.mira.id],
    );
    // A presale row of the reader's own for a sale the web does not show: it must never reach them.
    await admin.query(
      `INSERT INTO social_notifications (account_id, kind, source_key, presale_id, occurred_at_ms, data)
       VALUES ($1, 'claim', 'claim:old', $2, $3, '{}')`,
      [ACCOUNTS.kai.id, OLD_SALE, NOW - HOUR],
    );
    await admin.query(advanceWatermark(1_050, 0, "market"));
    await drain(w);
    await w.release();
    const kai = ACCOUNTS.kai.did;

    const page = await json<SocialNotificationPage>(await routes.page.GET(request(kai, "/api/social/me/notifications"), testClient()), "notification-page");
    assert.equal(page.unread_count, page.items.length);
    assert.equal(page.next_cursor, null);
    // The unshown sale's row is in the table and out of the page and the count.
    assert.deepEqual(page.items.map((item) => item.kind).sort(), ["follow", "graduated"]);

    const follow = page.items.find((item) => item.kind === "follow")!;
    assert.equal(follow.title, "Mira blasted $2,000 into Meridian");
    assert.equal(follow.sub, "“Been using their app for months”");
    assert.deepEqual(follow.actor, { callsign: "mirachen", display_name: "Mira Chen", avatar_url: null, verified: true });
    assert.equal(follow.href, `/coin/${L1}`);
    assert.deepEqual(follow.coin, { coin_key: L1, coin_type: C1, name: "Meridian", symbol: "MRDN", icon_url: "https://cdn.blast.fun/mrdn.png" });
    assert.equal(follow.presale, null);

    const graduated = page.items.find((item) => item.kind === "graduated")!;
    assert.deepEqual([graduated.title, graduated.sub], ["Meridian graduated", "Now trading on Bluefin"]);
    assert.equal(graduated.href, `/coin/${L1}`);

    // Another account sees its own rows and no one else's.
    const bob = await json<SocialNotificationPage>(await routes.page.GET(request(ACCOUNTS.bob.did, "/api/social/me/notifications"), testClient()), "notification-page");
    assert.deepEqual(bob.items.map((item) => item.kind), ["graduated"]);

    // Marking read through the highest id the page shows — what the web client
    // sends — clears the caller's count and nobody else's. The highest id is
    // not always the first row: the page orders by event time, and the
    // graduation here happened after a buy that was inserted later.
    const highest = page.items.map((item) => item.id).reduce((a, b) => (BigInt(a) > BigInt(b) ? a : b));
    assert.notEqual(highest, page.items[0]!.id, "the fixture puts the highest id below the newest row");
    const marked = await routes.readAll.POST(
      new Request(`${ORIGIN}/api/social/me/notifications/read`, {
        method: "POST", headers: { authorization: `Bearer ${token(kai)}`, origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ through: highest }),
      }),
      testClient(),
    );
    assert.equal((await json<{ unread_count: number }>(marked, "notification-unread-response")).unread_count, 0);
    const bobCount = await json<{ unread_count: number }>(
      await routes.unread.GET(request(ACCOUNTS.bob.did, "/api/social/me/notifications/unread"), testClient()), "notification-unread-response");
    assert.equal(bobCount.unread_count, 1);
  }));

test("a backed presale tells its backers it succeeded or failed, once, by preference, and the page opens the sale", { skip }, () =>
  withDatabase(async ({ admin, routes, worker }) => {
    const FUNDED = hex("5a1e1");
    const CANCELLED = hex("5a1e2");
    const sale = (id: string, name: string, symbol: string, lifecycle: ChainPresaleRow["lifecycle"]): ChainPresaleRow => ({
      presale_id: id, sale_token: `${id}::coin::${symbol}`, quote_type: QUOTE, sale_symbol: symbol, sale_name: name,
      sale_icon_url: `https://cdn.blast.fun/${symbol.toLowerCase()}.png`, sale_decimals: 9, quote_symbol: "USDC", quote_decimals: 6,
      lifecycle, start_ms: NOW - 2 * DAY, end_ms: NOW - HOUR, raise_target: "1000000000", min_commitment: "1000000",
      wallet_cap: null, total_commitments: "1250000000", participants: 3, venue: "cetus", pool_id: null, updated_checkpoint: 1_000,
    });
    const position = (presale_id: string, wallet: string, claimed = false) => ({
      presale_id, wallet, commitment: "100000000", last_commit_ms: NOW - DAY,
      claim_digest: claimed ? `Claim${wallet.slice(-2)}`.padEnd(44, "1") : null,
      claimed_tokens: claimed ? "1" : null, claimed_quote_refund: claimed ? "0" : null, claimed_ms: claimed ? NOW - HOUR : null,
    });
    await seedChainRead(admin, {
      presales: [sale(FUNDED, "Kelp", "KELP", "migrated"), sale(CANCELLED, "Tidal", "TIDE", "cancelled")],
      // Kai backed both; Bob backed Kelp and already claimed; Nadia backed Kelp with the funded switch off.
      presale_positions: [
        position(FUNDED, ACCOUNTS.kai.wallet), position(FUNDED, ACCOUNTS.bob.wallet, true), position(FUNDED, ACCOUNTS.nadia.wallet),
        position(CANCELLED, ACCOUNTS.kai.wallet),
      ],
    });
    // The first pass starts the step at the presale watermark: sales that ended before it are not announced.
    await admin.query(advanceWatermark(1_000, 0, "presale"));
    const w = worker();
    await w.runPass();
    await seedChainRead(admin, {
      presale_lifecycle: [
        { presale_id: FUNDED, state: "funded", digest: "Fund".padEnd(44, "1"), timestamp_ms: NOW - HOUR, checkpoint: 1_010 },
        { presale_id: FUNDED, state: "migrated", digest: "Migr".padEnd(44, "1"), timestamp_ms: NOW - 30 * 60_000, checkpoint: 1_060 },
        { presale_id: CANCELLED, state: "cancelled", digest: "Canc".padEnd(44, "1"), timestamp_ms: NOW - 20 * 60_000, checkpoint: 1_020 },
      ],
    });
    await admin.query(advanceWatermark(1_050, 0, "presale"));
    await drain(w);
    let keys = keysOf((await stored(admin)).filter((row) => row.kind === "funded" || row.kind === "claim"));
    assert.deepEqual(keys, [`kai|claim:${CANCELLED}`, `bob|funded:${FUNDED}`, `kai|funded:${FUNDED}`].sort());
    // The migration at 1,060 waits for the watermark; then only the backer who has not claimed hears it.
    await admin.query(advanceWatermark(1_100, 0, "presale"));
    await drain(w);
    keys = keysOf((await stored(admin)).filter((row) => row.kind === "funded" || row.kind === "claim"));
    // Nadia's funded switch is off, but claims are on: her tokens wait for her.
    assert.deepEqual(keys, [`kai|claim:${CANCELLED}`, `kai|claim:${FUNDED}`, `nadia|claim:${FUNDED}`, `bob|funded:${FUNDED}`, `kai|funded:${FUNDED}`].sort());
    await w.release();

    const page = await json<SocialNotificationPage>(await routes.page.GET(request(ACCOUNTS.kai.did, "/api/social/me/notifications"), testClient()), "notification-page");
    const words = page.items.filter((item) => item.presale !== null).map((item) => [item.kind, item.title, item.sub, item.href]);
    assert.deepEqual(words.sort(), [
      ["claim", "Kelp launched", "Your $KELP are ready to claim", `/presale/${FUNDED}`],
      ["claim", "Tidal didn\u2019t reach its target", "Your refund is ready to claim", `/presale/${CANCELLED}`],
      ["funded", "Kelp is funded", "1.3× oversubscribed · trading opens on Cetus", `/presale/${FUNDED}`],
    ]);
  }));
