import { testClient } from "../../../../../../packages/core/test/fixtures/lib/web-security/client-address.ts";
import { withSocialCoverage } from "../../../../test/fixtures/modules/social/worker/shared-evidence-fixture.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { seedChainRead, type ChainActivityRow } from "../../../../../../packages/core/test/fixtures/modules/database/chain-read-rows.ts";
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
const SLOT_MAX = 4_294_967_295;
import { createSocialNotificationRoutes } from "@blast/server/modules/social/notifications/route.ts";
import { hex, uuid } from "../../../../../../packages/core/test/kit.ts";

/**
 * UI-13 notifications end to end on a disposable database: the generator
 * steps on the social worker runtime as `blast_watcher` over the fixture
 * `chain_read_v1` views (idempotent, watermark-bounded, preference-aware,
 * fanned out on write), then the routes as `blast_web` with a real Privy
 * token verifier and the Postgres rate limiter.
 *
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

// Fixture activity is timestamped from NOW. Keep the watermark anchored to the
// same clock even if setting up a fresh database takes over a minute.
const marketCut = (checkpoint: number) => advanceWatermark(checkpoint,
  Date.now() - NOW + 2 * HOUR - (checkpoint - 1000) * 60_000, "market");

/** Two Blast curve coins: their curve pool's id is the launch, and the coin's page. */
const L1 = hex("1a0c4");
const L2 = hex("2b1d5");
const C1 = `${hex("c1")}::meridian::MRDN`;
const C2 = `${hex("c2")}::sable::SABL`;
const QUOTE = `${hex("dc")}::usdc::USDC`;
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
  disableTrading: () => void;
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
async function seedGraduation(admin: Pool, coinType: string, checkpoint: number, atMs = NOW - HOUR): Promise<unknown> {
  await admin.query("UPDATE pools SET lifecycle = 'migrated' WHERE coin_type = $1 AND venue = 'blast_curve'", [coinType]);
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
    await seedCurveCoin(admin, C1, L1, "Meridian", "MRDN");
    await seedCurveCoin(admin, C2, L2, "Sable", "SABL");
    // The market pipeline starts at checkpoint 1,000, two hours behind.
    await admin.query(marketCut(1_000));
    const accounts = new PostgresSocialAccounts(() => web);
    let trading = true;
    const kit = createSocialRouteKit({
      tradingVisible: () => trading,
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
        steps: notificationSteps({ batchSize: 2, retentionDays: 90, unlockLeadDays: 7, participantMilestones: async () => [] }),
        config: { intervalMs: 50, maxBackoffMs: 400, leaseTtlMs: 60_000 },
        holder: `00000000-0000-4000-8000-${holder.toString(16).padStart(12, "0")}`,
        log,
        alerts: createSocialAlerts({ webhookUrl: null, log }),
      }), admin);
    };
    await run({ admin, watcher, web, worker, disableTrading: () => { trading = false; }, routes: createSocialNotificationRoutes({ kit }), logs });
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
    if (report.counts.notifications_written === 0 && index > 2) return total;
  }
  return total;
}

function request(did: string | null, path: string, method = "GET"): Request {
  return new Request(`${ORIGIN}${path}?curves=1`, { method, headers: did ? { authorization: `Bearer ${token(did)}` } : {} });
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
    assert.deepEqual(rows.find((row) => row.source_key === `follow:${activityId(miraBig)}`)?.data, { usd: "2000.4", side: "buy", wallet: ACCOUNTS.mira.wallet });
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
      "UPDATE social_worker_state SET value = jsonb_build_object('c', 1000, 't', 0, 'e', 0, 'p', 0, 'ts', $1::bigint) WHERE name = 'notify-curve-trades'",
      [NOW - 3 * HOUR],
    );
    assert.equal(await drain(second), 0, "the same buys again write no second row");
    assert.deepEqual(keysOf(await stored(admin)), [
      `kai|follow:${activityId(miraBig)}`,
      `kai|follow:${activityId(miraAgain)}`,
    ]);
    await second.release();
  }));

test("a buy off the curve, a dust buy, and a u32 slot on the batch edge are all passed over", { skip }, () =>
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

    // Only the real curve buy reaches Kai, and the step still runs.
    assert.deepEqual(keysOf(await stored(admin)), [`kai|follow:${activityId(real)}`]);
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
    // Presale without published metadata stays hidden.
    await admin.query(
      `INSERT INTO social_notifications (account_id, kind, source_key, presale_id, occurred_at_ms, data)
       VALUES ($1, 'claim', 'claim:old', $2, $3, '{}')`,
      [ACCOUNTS.kai.id, OLD_SALE, NOW - HOUR],
    );
    await admin.query(advanceWatermark(1_050, 0, "market"));
    await drain(w);
    await w.release();
    const kai = ACCOUNTS.kai.did;

    const headers = { authorization: `Bearer ${token(kai)}`, origin: ORIGIN };
    const legacy = new Request(`${ORIGIN}/api/social/me/notifications`, { headers });
    const oldPage = await json<SocialNotificationPage>(await routes.page.GET(legacy, testClient()), "notification-page");
    assert.deepEqual(oldPage.items, []);
    assert.equal(oldPage.unread_count, 0);
    const oldRead = new Request(`${legacy.url}/read`, { method: "POST", headers });
    await json(await routes.readAll.POST(oldRead, testClient()), "notification-unread-response");

    const page = await json<SocialNotificationPage>(await routes.page.GET(request(kai, "/api/social/me/notifications"), testClient()), "notification-page");
    assert.equal(page.unread_count, page.items.length);
    assert.equal(page.next_cursor, null);
    // The presale row is in the table and out of the page and the count.
    assert.deepEqual(page.items.map((item) => item.kind).sort(), ["follow", "graduated"]);

    const follow = page.items.find((item) => item.kind === "follow")!;
    assert.equal(follow.title, "Mira bought $2,000 of Meridian");
    assert.equal(follow.sub, "“Been using their app for months”");
    assert.deepEqual(follow.actor, { callsign: "mirachen", display_name: "Mira Chen", avatar_url: null, verified: false });
    assert.equal(follow.href, `/coin/${L1}`);
    assert.deepEqual(follow.coin, { coin_key: L1, coin_type: C1, name: "Meridian", symbol: "MRDN", icon_url: "https://cdn.blast.fun/mrdn.png" });
    assert.equal(follow.presale, null);

    const graduated = page.items.find((item) => item.kind === "graduated")!;
    assert.deepEqual([graduated.title, graduated.sub], ["Meridian bonded", "Now trading on Bluefin"]);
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
      new Request(`${ORIGIN}/api/social/me/notifications/read?curves=1`, {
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

test("buyers hear once at 90%, followers see sells, and a private actor disappears", { skip }, () =>
  withDatabase(async ({ admin, routes, worker, disableTrading }) => {
    const w = worker();
    await w.runPass();
    const kai = ACCOUNTS.kai;
    await admin.query("UPDATE social_notification_preferences SET almost_full = false WHERE account_id = $1", [ACCOUNTS.nadia.id]);
    await admin.query(`UPDATE pools SET params = '{"graduation_target":"1000"}', quote_reserve = 899 WHERE coin_type = $1`, [C1]);
    await seedChainRead(admin, { activity: [buy(1001, kai.wallet), buy(1002, ACCOUNTS.nadia.wallet)] });
    await admin.query(marketCut(1002));
    await drain(w);
    assert.deepEqual(await stored(admin), []);
    await admin.query("UPDATE pools SET quote_reserve = 900 WHERE coin_type = $1", [C1]);
    const sale = buy(1004, ACCOUNTS.mira.wallet, { kind: "trade_sell" });
    // A trade ahead of the current watermark does not suppress this live observation.
    await seedChainRead(admin, { activity: [buy(1003, kai.wallet), sale, buy(1005, kai.wallet)] });
    await admin.query(marketCut(1004));
    await drain(w);
    assert.equal((await stored(admin)).filter(row => row.kind === "fill").length, 1);
    await admin.query(marketCut(1005));
    await drain(w);
    await w.release();
    assert.deepEqual(keysOf(await stored(admin)), [`kai|bonding:${L1}`, `kai|follow:${activityId(sale)}`]);
    const get = () => routes.page.GET(request(kai.did, "/api/social/me/notifications"), testClient());
    const page = await json<SocialNotificationPage>(await get(), "notification-page");
    assert.deepEqual(page.items.map(item => item.title), ["Meridian reached 90% of its bonding target", "Mira sold $100 of Meridian"]);
    assert.equal(page.unread_count, 2);
    await admin.query("DELETE FROM social_account_wallets WHERE address = $1", [ACCOUNTS.mira.wallet]);
    assert.equal((await json<SocialNotificationPage>(await get(), "notification-page")).unread_count, 1);
    await admin.query("INSERT INTO social_account_wallets (account_id, address, kind, verified_at) VALUES ($1, $2, 'external', $3)",
      [ACCOUNTS.mira.id, ACCOUNTS.mira.wallet, new Date(NOW - DAY)]);
    assert.equal((await json<SocialNotificationPage>(await get(), "notification-page")).unread_count, 2);
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [ACCOUNTS.mira.id]);
    const hidden = await json<SocialNotificationPage>(await get(), "notification-page");
    assert.equal(hidden.unread_count, 1);
    assert.equal(hidden.items.length, 1);
    const newest = new Request(`${ORIGIN}/api/social/me/notifications/unread?curves=1&newest=1`, { headers: { authorization: `Bearer ${token(kai.did)}` } });
    assert.deepEqual(await json(await routes.unread.GET(newest, testClient()), "notification-unread-newest-response"),
      { unread_count: 1, newest_unread_id: hidden.items[0]!.id });
    disableTrading();
    const disabled = await json<SocialNotificationPage>(await get(), "notification-page");
    assert.deepEqual(disabled.items, []);
    assert.equal(disabled.unread_count, 0);
  }));
