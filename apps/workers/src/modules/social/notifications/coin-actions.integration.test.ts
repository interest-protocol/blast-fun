import { testClient } from "../../../../../../packages/core/test/fixtures/lib/web-security/client-address.ts";
import { seedSocialCheckpoint, withSocialCoverage } from "../../../../test/fixtures/modules/social/worker/shared-evidence-fixture.ts";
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
import { createSocialNotificationRoutes } from "@blast/server/modules/social/notifications/route.ts";
import { hex, uuid } from "../../../../../../packages/core/test/kit.ts";

/**
 * Coin action notifications (`coin-actions.ts`) end to end on a disposable
 * database, beside the curve and presale steps they leave as they are: the
 * steps on the social worker runtime as `blast_watcher` over the fixture
 * `chain_read_v1` views, then the page as `blast_web` asking for coins.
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
const pipelineCut = (checkpoint: number, pipeline: "market" | "presale") => advanceWatermark(checkpoint,
  Date.now() - NOW + 2 * HOUR - (checkpoint - 1000) * 60_000, pipeline);
const cut = (checkpoint: number) => `${pipelineCut(checkpoint, "market")}; ${pipelineCut(checkpoint, "presale")}`;

/** Two Blast curve coins: their curve pool's id is the launch, and the coin's page. */
const L1 = hex("1a0c4");
const L2 = hex("2b1d5");
const C1 = `${hex("c1")}::meridian::MRDN`;
const C2 = `${hex("c2")}::sable::SABL`;
const QUOTE = `${hex("dc")}::usdc::USDC`;
const LAUNCHPAD = hex("1a7");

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
  worker: (batchSize?: number) => SocialWorker;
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
    // The market and presale pipelines start at checkpoint 1,000, two hours behind.
    await admin.query(cut(1_000));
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
    const worker = (batchSize = 2) => {
      holder += 1;
      return withSocialCoverage(createSocialWorker({
        selection: { network: FIXTURE_NETWORK, deployment: FIXTURE_FINGERPRINT },
        pool: watcher,
        steps: notificationSteps({
          batchSize, retentionDays: 90, unlockLeadDays: 7, participantMilestones: async () => [],
          coinActions: { batchSize, launchpadPackage: LAUNCHPAD, network: FIXTURE_NETWORK, notifyTransfers: true },
        }),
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

test("following a coin and its dev: each event reaches each follower once, beside the curve steps, and what a stranger does is not the coin's news", { skip }, () =>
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
    // Mira is not Sable's dev, and her venue buy of it reaches only her followers.
    const miraOther = buy(1_004, mira.wallet, { coin_type: C2, venue: "cetus" });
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
    // Meridian graduates: its followers hear of it with its buyers, once each.
    await seedGraduation(admin, C1, 1_048);
    await admin.query(cut(1_050));
    await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive = 1050 WHERE pipeline = 'vesting'");
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_coverage SET through_checkpoint = 1050");
    await drain(w);

    const events = [
      `follow:${activityId(devSell)}`, "vest_claim:1020:3:0", `creator_fees:FeeDigest:${L1}`,
      `creator_caps:CapsDigest:${L1}`, `airdrop:DropDigest:${L1}`, `graduated:${L1}`,
    ];
    // Kai follows Mira and the coin, and hears of each event once; Bob hears the coin's news; Mira
    // hears only its graduation, never her own actions; Nadia's switches are off; the stranger reaches nobody.
    const rows = await stored(admin);
    assert.deepEqual(keysOf(rows), [
      ...events.flatMap((event) => [`kai|${event}`, `bob|${event}`]),
      `kai|follow:${activityId(miraOther)}`,
      `mira|graduated:${L1}`,
    ].sort());
    assert.equal(rows.some((row) => row.account_id === nadia.id), false);
    // Every row with an actor names the acting wallet, which the reads check.
    assert.ok(rows.filter((row) => row.kind === "follow").every((row) => row.data.wallet === mira.wallet));

    // A replay of every range writes nothing new.
    await admin.query(`UPDATE social_worker_state SET value = jsonb_build_object('c', 1000)
      WHERE name IN ('notify-coin-graduations', 'notify-launch-actions', 'notify-vesting', 'notify-transfers')`);
    assert.equal(await drain(w), 0);
    await w.release();

    const page = await json<SocialNotificationPage>(await routes.page.GET(request(bob.did, "/api/social/me/notifications"), testClient()), "notification-page");
    assert.deepEqual(page.items.map((item) => [item.title, item.sub]), [
      ["Meridian bonded", "Now trading on Bluefin"],
      ["Mira airdropped 3 MRDN to 3 wallets", "Meridian’s dev"],
      ["Mira claimed the creator caps of Meridian", "Meridian’s dev"],
      ["Mira claimed 5,000 USDC in creator fees from Meridian", "Meridian’s dev"],
      ["Mira claimed 0.25 MRDN from vesting", "Meridian’s dev"],
      ["Mira sold $100 of Meridian", "Meridian’s dev"],
    ]);
    assert.ok(page.items.every((item) => item.href === `/coin/${L1}`));
  }));

test("a dev's sale reaches everybody holding the coin once, but no dust holder, not the dev and no small sale", { skip }, () =>
  withDatabase(async ({ admin, worker }) => {
    const { kai, mira, bob, nadia } = ACCOUNTS;
    // Mira launched both coins and never moved their caps. Whoever the metadata calls the creator is nobody here.
    await admin.query("UPDATE coins SET launcher = $1, creator = $2 WHERE coin_type = ANY($3)", [mira.wallet, bob.wallet, [C1, C2]]);
    const second = hex("a22");
    await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'external', $3)", [second, mira.id, new Date(NOW - 60 * DAY)]);
    const held = (coin_type: string, owner: string, balance: string) => ({ coin_type, owner, balance, updated_checkpoint: 1_000 });
    // A coin sells for $100, so a hundredth of one is worth the dollar that counts as holding.
    await seedChainRead(admin, { coin_balances: [
      held(C1, kai.wallet, "10000000"), held(C1, bob.wallet, "5000000000"), held(C1, nadia.wallet, "5000000000"),
      held(C1, second, "5000000000"), held(C1, hex("ff"), "5000000000"),
      held(C2, bob.wallet, "9999999"),
    ] });
    const w = worker();
    await w.runPass();
    const sell = (checkpoint: number, fields: Partial<ChainActivityRow> = {}) => buy(checkpoint, mira.wallet, { kind: "trade_sell", ...fields });
    const big = sell(1_001);
    const small = sell(1_002, { usd_value: "9.99", coin_amount: "99900000" });
    const other = sell(1_003, { coin_type: C2 });
    const bought = buy(1_070, mira.wallet);
    const stranger = buy(1_005, hex("ff"), { kind: "trade_sell" });
    // Over an hour after her sale Mira sent the coins of that buy on: the row it left repeats its payment, without dollars, and is no sale.
    const sentOn = { ...bought, kind: "trade_sell", event_slot: 4_294_967_295, part: 1, venue: "other", usd_value: null };
    await seedChainRead(admin, { activity: [big, small, other, bought, sentOn, stranger] });
    await admin.query(cut(1_080));
    await drain(w);

    const keys = [
      // Kai follows Mira and holds the coin: one row a trade. Bob only holds it.
      ...[big, other, bought].map((row) => `kai|follow:${activityId(row)}`), `bob|follow:${activityId(big)}`,
    ].sort();
    const rows = await stored(admin);
    assert.deepEqual(keysOf(rows), keys);
    assert.deepEqual(rows.find((row) => row.account_id === bob.id)!.data, { usd: "100", side: "sell", dev: true, wallet: mira.wallet });

    await admin.query("DELETE FROM social_worker_state WHERE name = 'notify-coin-trades'");
    await admin.query(`INSERT INTO social_worker_state (name, value) VALUES ('notify-coin-trades', $1)`,
      [JSON.stringify({ c: 1_000, t: 0, e: 0, p: 0, ts: NOW - 2 * HOUR })]);
    await w.release();
    await drain(worker());
    assert.deepEqual(keysOf(await stored(admin)), keys);
  }));

test("once the fee cap moves, its owner's sale is the dev's and the launcher's is the launcher's, under one limit", { skip }, () =>
  withDatabase(async ({ admin, routes, worker }) => {
    const { kai, mira, bob } = ACCOUNTS;
    const owner = hex("0e");
    await admin.query("UPDATE coins SET launcher = $1, metadata = metadata || jsonb_build_object('dev', $2::text) WHERE coin_type = $3", [mira.wallet, owner, C1]);
    await seedChainRead(admin, { coin_balances: [{ coin_type: C1, owner: bob.wallet, balance: "5000000000", updated_checkpoint: 1_000 }] });
    const w = worker();
    await w.runPass();
    // Checkpoints are minutes. The dev's follows the launcher's within the hour and is no larger, until it is twice as large.
    const launcher = buy(1_001, mira.wallet, { kind: "trade_sell" });
    const quiet = buy(1_002, owner, { kind: "trade_sell" });
    const dev = buy(1_003, owner, { kind: "trade_sell", usd_value: "200" });
    // What else a launcher without the cap does with the coin is not its news.
    const bought = buy(1_004, mira.wallet, { usd_value: "900" });
    await seedChainRead(admin, { activity: [launcher, quiet, dev, bought] });
    await admin.query(cut(1_010));
    await drain(w);
    await w.release();
    const rows = await stored(admin);
    assert.deepEqual(keysOf(rows), [
      `bob|follow:${activityId(launcher)}`, `bob|follow:${activityId(dev)}`,
      // Kai follows Mira and does not hold the coin.
      `kai|follow:${activityId(launcher)}`, `kai|follow:${activityId(bought)}`,
    ].sort());
    assert.equal(rows.find((row) => row.account_id === kai.id && row.data.side === "sell")!.data.launcher, true);
    const page = await json<SocialNotificationPage>(await routes.page.GET(request(bob.did, "/api/social/me/notifications"), testClient()), "notification-page");
    assert.deepEqual(page.items.map((item) => [item.title, item.sub]), [["The dev sold $200 of Meridian", ""], ["Mira sold $100 of Meridian", "Meridian’s launcher"]]);
  }));

test("a coin that began as a presale reaches its followers from either list and its holders, like a curve coin", { skip }, () =>
  withDatabase(async ({ admin, routes, worker }) => {
    const { kai, mira, bob, nadia } = ACCOUNTS;
    const [trading, cancelled] = [hex("5a1e1"), hex("5a1e2")];
    const coinType = `${hex("c3")}::cobalt::COB`;
    const sale = (presale_id: string, sale_token: string, lifecycle: "migrated" | "cancelled") => ({
      presale_id, sale_token, creator: mira.wallet, quote_type: QUOTE, sale_symbol: "COB", sale_name: "Cobalt", sale_icon_url: "https://cdn.blast.fun/cob.png", sale_decimals: 9,
      quote_symbol: "USDC", quote_decimals: 6, lifecycle, start_ms: NOW - 3 * DAY, end_ms: NOW - DAY, raise_target: "1000000", min_commitment: "1", wallet_cap: null,
      total_commitments: "1000000", participants: 1, venue: "cetus" as const, pool_id: hex("9001"), updated_checkpoint: 1_000,
    });
    await seedChainRead(admin, {
      // Meridian's sale was cancelled, so Meridian stays a curve coin.
      presales: [sale(cancelled, C1, "cancelled")],
      coin_balances: [{ coin_type: coinType, owner: nadia.wallet, balance: "5000000000", updated_checkpoint: 1_000 }],
    });
    // Bob follows the coin with the icon, Kai with the older button and the icon; Nadia holds it and follows Mira.
    await admin.query("DELETE FROM social_follows WHERE follower_account_id = $1", [kai.id]);
    await admin.query("DELETE FROM social_notification_preferences");
    await admin.query("INSERT INTO social_watchlist (account_id, presale_id) VALUES ($1, $3), ($2, $3)", [bob.id, kai.id, trading]);
    await admin.query("INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1, 'presale', $2, 'user'), ($1, 'presale', $3, 'user')", [kai.id, trading, cancelled]);
    // A curve of the same coin, launched by somebody else, does not decide whose sale this is.
    const launch = hex("3c1e6");
    await seedCurveCoin(admin, coinType, launch, "Cobalt", "COB");
    const w = worker();
    await w.runPass();
    const onPool = { coin_type: coinType, venue: "cetus" } as const;
    // On that curve too, a sale is the dev's: the second one, within the hour and no larger, is quiet.
    const sold = buy(1_001, mira.wallet, { coin_type: coinType, kind: "trade_sell" });
    const quiet = buy(1_002, mira.wallet, { coin_type: coinType, kind: "trade_sell" });
    const bought = buy(1_003, mira.wallet, onPool);
    // The curve's launcher is nobody to this coin, and Mira is nobody to Meridian: only her follower hears of that one.
    const stranger = buy(1_004, hex("de"), { ...onPool, kind: "trade_sell" });
    const elsewhere = buy(1_005, mira.wallet);
    await seedChainRead(admin, { activity: [sold, quiet, bought, stranger, elsewhere] });
    // The curve's own events stay its launch's: Mira claims its creator caps.
    await seedSocialCheckpoint(admin, 1_006, NOW - 2 * HOUR + 6 * 60_000);
    await admin.query(`INSERT INTO blast_infra_fixture.transaction_evidence (digest, checkpoint, timestamp_ms, sender, success, events)
      VALUES ('CobaltCaps', 1006, $1, $2, true, $3::jsonb)`,
    [NOW - 2 * HOUR + 6 * 60_000, mira.wallet, JSON.stringify([{ eventType: `${LAUNCHPAD}::events::CreatorCapsClaimed<${coinType}, ${QUOTE}>`, bcs: "" }])]);
    // The trades are indexed before the sale is: they wait for it.
    await admin.query(pipelineCut(1_010, "market"));
    await drain(w);
    assert.deepEqual(keysOf(await stored(admin)).filter((key) => key.includes("|follow:")), []);
    await seedChainRead(admin, { presales: [sale(trading, coinType, "migrated")] });
    await admin.query(cut(1_010));
    await drain(w);
    await w.release();
    assert.deepEqual(keysOf(await stored(admin)), [
      ...[kai, bob, nadia].map((account) => `${who(account.id)}|follow:${activityId(sold)}`),
      ...[kai, bob, nadia].map((account) => `${who(account.id)}|follow:${activityId(bought)}`),
      `nadia|follow:${activityId(elsewhere)}`, `nadia|creator_caps:CobaltCaps:${launch}`,
    ].sort());
    const page = await json<SocialNotificationPage>(await routes.page.GET(request(bob.did, "/api/social/me/notifications"), testClient()), "notification-page");
    assert.deepEqual(page.items.map((item) => [item.title, item.sub, item.href]), [
      ["Mira bought $100 of Cobalt", "Cobalt’s dev", `/presale/${trading}`], ["Mira sold $100 of Cobalt", "Cobalt’s dev", `/presale/${trading}`],
    ]);
    // Her X handle alone is no check mark, as on any coin.
    assert.ok(page.items.every((item) => item.actor?.verified === false));
  }));

test("a dev selling in steps is one alert an hour to each person, and a sale twice as large gets through", { skip }, () =>
  withDatabase(async ({ admin, worker }) => {
    const { mira, bob } = ACCOUNTS;
    await admin.query("UPDATE coins SET launcher = $1, creator = $1 WHERE coin_type = $2", [mira.wallet, C1]);
    await seedChainRead(admin, { coin_balances: [{ coin_type: C1, owner: bob.wallet, balance: "5000000000", updated_checkpoint: 1_000 }] });
    const w = worker(500);
    await w.runPass();
    // Checkpoints are minutes. Kai follows Mira, Bob holds the coin.
    const sell = (checkpoint: number, usd: string) => buy(checkpoint, mira.wallet, { kind: "trade_sell", usd_value: usd });
    const steps = Array.from({ length: 20 }, (_, index) => sell(1_001 + index, "10"));
    const told = [steps[0]!, sell(1_022, "20"), sell(1_023, "500"), sell(1_083, "10")];
    const quiet = [sell(1_021, "19.99"), sell(1_040, "600"), sell(1_082, "10"), sell(1_084, "9.99")];
    await seedChainRead(admin, { activity: [...steps, ...told.slice(1), ...quiet] });
    await admin.query(cut(1_100));
    // The first pass ends at the coin's twentieth sale.
    for (let pass = 0; pass < 2; pass += 1) await w.runPass();
    await w.release();
    const keys = told.flatMap((row) => ["kai", "bob"].map((name) => `${name}|follow:${activityId(row)}`)).sort();
    assert.deepEqual(keysOf(await stored(admin)), keys);

    // Read again in passes of two: nobody hears anything twice.
    await admin.query("UPDATE social_worker_state SET value = $1 WHERE name IN ('notify-coin-trades', 'notify-curve-trades')",
      [JSON.stringify({ c: 1_000, t: 0, e: 0, p: 0, ts: NOW - 2 * HOUR })]);
    const again = worker();
    for (let pass = 0; pass < 16; pass += 1) assert.equal((await again.runPass()).counts.notifications_written, 0);
    await again.release();
    assert.deepEqual(keysOf(await stored(admin)), keys);
  }));
