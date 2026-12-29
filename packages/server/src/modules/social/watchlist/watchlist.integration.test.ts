import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { exactPool } from "@blast/server/config/exact-pool.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { advanceWatermark, urlAs, useFixtureClock } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import type { PadCoin } from "@blast/core/modules/launchpad-contract/pads.ts";
import { SOCIAL_WATCHLIST_LIMIT, type SocialWatchlistIds, type SocialWatchlistKeys, type SocialWatchlistPage } from "@blast/core/modules/social/contracts/watchlist.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { PRESALE_STORY_ACCOUNTS, seedPresaleStory, type PresaleStory } from "../../../../../core/test/fixtures/modules/social/presales/presale-story.ts";
import { homeListCoinSources } from "@blast/server/modules/social/home/sources.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { createSocialWatchlistRoutes } from "@blast/server/modules/social/watchlist/route.ts";

/**
 * UI-12 (OA-11): the watchlist routes over the design's sample sales. Writes
 * and reads run as the web role on the primary; every answer is private.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-watchlist-app";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const validator = createSocialValidator();
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 6, statementTimeoutMs: 5_000 };
const NOW = Date.UTC(2026, 9, 3, 18);
const PRIVATE = "private, no-store";

function bearer(did: string): string {
  const now = Math.floor(Date.now() / 1_000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: now + 3_600, iat: now - 60, iss: "privy.io", sid: "s-1", sub: did });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `Bearer ${header}.${payload}.${signature.toString("base64url")}`;
}
const KAI = bearer("did:privy:presale-story-kai");
const LUCA = bearer("did:privy:presale-story-luca");
const STRANGER = bearer("did:privy:nobody-here");

type Send = (method: "GET" | "PUT" | "DELETE", path: string, token?: string) => Promise<Response>;
type Pads = { coin: (coinType: string) => Promise<PadCoin | null> };
type Fixture = Readonly<{ admin: Pool; story: PresaleStory; send: Send; pads: Pads }>;

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const { url } = database;
  const admin = createPool(url, { max: 4 });
  await useFixtureClock(admin, NOW);
  const story = await seedPresaleStory(admin, { nowMs: NOW, crowd: 5 });
  await admin.query(advanceWatermark(70_000, 0, "market"));
  await admin.query(`UPDATE watermarks SET timestamp_ms_hi_inclusive = ${NOW} WHERE pipeline IN ('market', 'presale')`);
  const web = createRuntimePool(urlAs(url, "blast_web"), POOL, "social-watchlist-web");
  try {
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: createPrivyTokenVerifier({
        appId: APP_ID,
        verificationKey: keys.publicKey.export({ format: "pem", type: "spki" }).toString(),
      }),
      limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "social-watchlist-pepper-0123456789abcdef" }),
      accounts: new PostgresSocialAccounts(() => web),
      primary: () => web,
    });
    const db = autocommitReader(web, "social");
    const pads: Pads = { coin: async () => null };
    const routes = createSocialWatchlistRoutes({ kit, database: () => db, now: () => NOW, pads: () => pads });
    const send: Send = (method, path, token) => {
      const request = new Request(`${ORIGIN}${path}`, {
        method,
        headers: { "x-forwarded-for": "203.0.113.21", ...(token ? { authorization: token } : {}) },
      });
      if (path.startsWith("/api/social/me/watchlist/ids")) return routes.ids.GET(request, testClient());
      if (path.startsWith("/api/social/me/watchlist/keys")) return routes.keys.GET(request, testClient());
      if (path === "/api/social/me/watchlist" || path.startsWith("/api/social/me/watchlist?")) return routes.list.GET(request, testClient());
      return method === "PUT" ? routes.item.PUT(request, testClient()) : routes.item.DELETE(request, testClient());
    };
    await run({ admin, story, send, pads });
  } finally {
    await Promise.all([admin.end(), web.end()]);
    await database.drop();
  }
}

async function ok<T>(response: Response, schema: "watchlist-page" | "watchlist-ids-response" | "watchlist-keys-response"): Promise<T> {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(validator.validate(schema, body).errors, []);
  assert.equal(response.headers.get("cache-control"), PRIVATE);
  return body as T;
}

async function refused(response: Response, status: number, code: string): Promise<void> {
  const body = (await response.json()) as { error: { code: string } };
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(body.error.code, code);
  assert.equal(response.headers.get("cache-control"), PRIVATE);
}

const item = (id: string) => `/api/social/me/watchlist/${id}`;

test("UI-12 (OA-11): star and unstar idempotently; ids and keyset pages, newest first; private", { skip }, () =>
  withFixture(async ({ admin, story, send }) => {
    const { MRDN, SABL, KSTL, CBLT } = story.presaleIds;
    for (const id of [MRDN, SABL, KSTL]) {
      const response = await send("PUT", item(id!), KAI);
      assert.equal(response.status, 204);
      assert.equal(response.headers.get("cache-control"), PRIVATE);
    }
    // Starring again keeps the star (and its time).
    const before = await admin.query("SELECT created_at FROM social_watchlist WHERE presale_id = $1", [MRDN]);
    assert.equal((await send("PUT", item(MRDN!), KAI)).status, 204);
    assert.deepEqual((await admin.query("SELECT created_at FROM social_watchlist WHERE presale_id = $1", [MRDN])).rows, before.rows);

    const ids = await ok<SocialWatchlistIds>(await send("GET", "/api/social/me/watchlist/ids", KAI), "watchlist-ids-response");
    assert.deepEqual(ids.presale_ids, [KSTL, SABL, CBLT, MRDN], "Cobalt is followed from the older button");
    // Luca's list is his own.
    assert.deepEqual((await ok<SocialWatchlistIds>(await send("GET", "/api/social/me/watchlist/ids", LUCA), "watchlist-ids-response")).presale_ids, []);

    // Pages of two, then the rest: each with the presale's list summary and the total.
    const first = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?limit=2", KAI), "watchlist-page");
    assert.deepEqual(first.items.map((row) => [row.presale.name, row.presale.phase]), [["Kestrel", "trading"], ["Sable", "pending"]]);
    assert.equal(first.total, 3);
    assert.ok(first.next_cursor);
    assert.equal(first.items[0]!.presale.multiple, "4.2");
    const second = await ok<SocialWatchlistPage>(
      await send("GET", `/api/social/me/watchlist?limit=2&cursor=${first.next_cursor}`, KAI),
      "watchlist-page",
    );
    assert.deepEqual(second.items.map((row) => row.presale.name), ["Meridian"]);
    assert.equal(second.next_cursor, null);
    assert.ok(second.items[0]!.added_ms > 0);

    // Removing is idempotent; any well-formed id may be removed.
    assert.equal((await send("DELETE", item(SABL!), KAI)).status, 204);
    assert.equal((await send("DELETE", item(SABL!), KAI)).status, 204);
    assert.equal((await send("DELETE", item(`0x${"ab".repeat(32)}`), KAI)).status, 204);
    const after = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist", KAI), "watchlist-page");
    assert.deepEqual(after.items.map((row) => row.presale.name), ["Kestrel", "Meridian"]);
    assert.equal(after.total, 2);

    // Starring a sale is following it, so the sale's "Interested" counts it.
    assert.equal((await admin.query("SELECT 1 FROM social_follows WHERE follower_account_id = $1 AND target_id = $2", [PRESALE_STORY_ACCOUNTS.kai, KSTL])).rowCount, 1);
  }));

test("The watchlist keeps a starred sale but hides its multiple past 30 seconds of market lag", { skip }, () =>
  withFixture(async ({ admin, story, send }) => {
    const id = story.presaleIds.KSTL!;
    assert.equal((await send("PUT", item(id), KAI)).status, 204);
    for (const [lag, expected] of [[30_000, "4.2"], [30_001, null], [0, "4.2"]] as const) {
      await admin.query("UPDATE watermarks SET timestamp_ms_hi_inclusive = $1 WHERE pipeline = 'market'", [NOW - lag]);
      const page = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist", KAI), "watchlist-page");
      assert.deepEqual(page.items.map(({ presale }) => [presale.presale_id, presale.multiple]), [[id, expected]], `lag ${lag} ms`);
    }
  }));

test("Only a configured exact pool is watchable ahead of catalog publication", { skip }, () =>
  withFixture(async ({ story, send }) => {
    const { MRDN, CBLT } = story.presaleIds;
    const coin = exactPool()?.coinType ?? `0x${"b4".repeat(32)}::future::FUTURE`;
    const path = item(encodeURIComponent(coin));
    const saved = () => send("GET", "/api/social/me/watchlist/keys", KAI)
      .then((response) => ok<SocialWatchlistKeys>(response, "watchlist-keys-response"));
    const other = coin.replace(/^[^:]+/, `0x${coin.startsWith("0xb5") ? "b6".repeat(32) : "b5".repeat(32)}`);
    await refused(await send("PUT", item(encodeURIComponent(other)), KAI), 404, "not_found");
    if (exactPool()) {
      assert.equal((await send("PUT", path, KAI)).status, 204);
      assert.equal((await send("PUT", path, KAI)).status, 204);
      assert.deepEqual((await saved()).keys, [coin, CBLT, MRDN]);
      assert.equal((await send("DELETE", path, KAI)).status, 204);
    } else {
      await refused(await send("PUT", path, KAI), 404, "not_found");
    }
    assert.deepEqual((await saved()).keys, [CBLT, MRDN]);
  }));

test("A curve coin and a tracked pool coin are saved by type and stay off the sales page", { skip }, () =>
  withFixture(async ({ admin, story, send }) => {
    const curve = `0x${"c7".repeat(32)}::curve::CURVE`;
    const tracked = listedType("OLDIE");
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id,origin_kind,origin_id,meme_type,venue_type,venue,pool_id,quote_type,created_checkpoint,created_tx_slot)
      VALUES ($1,'launch',$1,$2,$3,'cetus',$1,$4,40000,0)`, [`0x${"c8".repeat(32)}`, curve, `0x${"f".repeat(64)}::cetus::Venue`, `0x${"2".padStart(64, "0")}::sui::SUI`]);
    const { MRDN, CBLT } = story.presaleIds;
    for (const key of [MRDN!, curve, tracked]) assert.equal((await send("PUT", item(encodeURIComponent(key)), KAI)).status, 204);
    assert.equal((await send("PUT", item(encodeURIComponent(curve)), KAI)).status, 204);
    const keys = await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response");
    assert.deepEqual(keys.keys, [tracked, curve, CBLT, MRDN], "Cobalt is followed from the older button");
    // The ids reply keeps its published shape: sales only.
    const ids = await ok<SocialWatchlistIds>(await send("GET", "/api/social/me/watchlist/ids", KAI), "watchlist-ids-response");
    assert.deepEqual(ids, { presale_ids: [CBLT, MRDN] });
    const page = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist", KAI), "watchlist-page");
    assert.deepEqual([page.items.map((row) => row.presale.presale_id), page.total], [[MRDN], 1]);
    // With follows (the story: Kai follows Meridian and Cobalt) the curve coin is still not counted.
    const card = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows", KAI), "watchlist-page");
    assert.deepEqual([card.items.map((row) => row.presale.presale_id), card.total], [[MRDN, story.presaleIds.CBLT], 2]);
    await admin.query("UPDATE blast_infra_fixture.vaults SET quote_type = $1 WHERE meme_type = $2", [TEST_SUI_COIN_TYPES[1], curve]);
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type = $1 WHERE presale_id = $2", [TEST_SUI_COIN_TYPES[0], MRDN]);
    assert.deepEqual((await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response")).keys, [tracked, CBLT]);
    const remaining = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows", KAI), "watchlist-page");
    assert.deepEqual([remaining.items.map((row) => row.presale.presale_id), remaining.total], [[story.presaleIds.CBLT], 1]);
    await refused(await send("PUT", item(encodeURIComponent(curve)), KAI), 404, "not_found");
    await admin.query("UPDATE blast_infra_fixture.presales SET quote_type = $1 WHERE presale_id = $2", [`0x${"2".padStart(64, "0")}::sui::SUI`, MRDN]);
    // An untracked type with no launch vault is unknown; a malformed one is refused.
    await refused(await send("PUT", item(encodeURIComponent(`0x${"c9".repeat(32)}::curve::NONE`)), KAI), 404, "not_found");
    await refused(await send("PUT", item(encodeURIComponent("0x2::sui::SUI")), KAI), 400, "invalid_parameter");
    for (const key of [tracked, curve]) assert.equal((await send("DELETE", item(encodeURIComponent(key)), KAI)).status, 204);
    assert.deepEqual((await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response")).keys, [CBLT, MRDN]);
  }));

test("Another launchpad's coin is saved by type, and only a launchpad that can't be asked is no answer", { skip }, () =>
  withFixture(async ({ story, send, pads }) => {
    const [pad, unknown] = [`0x${"e1".repeat(32)}::meme::MEME`, `0x${"e2".repeat(32)}::meme::NONE`];
    const asked: string[] = [];
    pads.coin = async (coinType) => { asked.push(coinType); return coinType === pad ? ({ coin_type: pad } as PadCoin) : null; };
    const savedKeys = async () => (await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response")).keys;
    const before = await savedKeys();
    for (let time = 0; time < 2; time += 1) assert.equal((await send("PUT", item(encodeURIComponent(pad)), KAI)).status, 204);
    assert.deepEqual(await savedKeys(), [pad, ...before]);
    await refused(await send("PUT", item(encodeURIComponent(unknown)), KAI), 404, "not_found");
    pads.coin = async (coinType) => { asked.push(coinType); throw new Error("away"); };
    await refused(await send("PUT", item(encodeURIComponent(unknown)), KAI), 503, "service_unavailable");
    // Our own coins and sales never wait for the launchpads.
    asked.length = 0;
    for (const key of [listedType("OLDIE"), story.presaleIds.MRDN!]) assert.equal((await send("PUT", item(encodeURIComponent(key)), KAI)).status, 204);
    assert.deepEqual(asked, []);
    assert.equal((await send("DELETE", item(encodeURIComponent(pad)), KAI)).status, 204);
    assert.ok(!(await savedKeys()).includes(pad));
  }));

test("A curve coin is saved from its opening round and Home lists it once it trades; a test-SUI one is refused", { skip }, () =>
  withFixture(async ({ admin, story, send }) => {
    const sui = `0x${"2".padStart(64, "0")}::sui::SUI`;
    const curve = `0x${"d1".repeat(32)}::curve::CURVE`;
    const onTestSui = `0x${"d2".repeat(32)}::curve::TEST`;
    await admin.query(`INSERT INTO blast_infra_fixture.coin_metadata (coin_type,name,symbol,decimals)
      VALUES ($1,'Curve','CURVE',9),($2,'Sui','SUI',9) ON CONFLICT DO NOTHING`, [curve, sui]);
    for (const [n, coin, quote] of [["1", curve, sui], ["2", onTestSui, TEST_SUI_COIN_TYPES[0]]] as const) {
      await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
        VALUES ($1, 'blast_curve', $2, $3, 'opening_round', 900, $4)`, [`blast_curve:0x${n.repeat(64)}`, coin, quote, NOW]);
    }
    assert.equal((await send("PUT", item(encodeURIComponent(curve)), KAI)).status, 204);
    await refused(await send("PUT", item(encodeURIComponent(onTestSui)), KAI), 404, "not_found");
    // A curated coin with no market here is saved while the indexer keeps a price for it, whichever coin it is.
    const gold = listedType("HARBOR");
    await admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type = ANY($1)", [[sui, gold]]);
    for (const coin of [sui, gold]) {
      await refused(await send("PUT", item(encodeURIComponent(coin)), LUCA), 404, "not_found");
      await seedChainRead(admin, { prices: [{ coin_type: coin, usd_price: "3.5", as_of_ms: NOW, source: "pyth" }] });
      assert.equal((await send("PUT", item(encodeURIComponent(coin)), LUCA)).status, 204);
    }
    assert.deepEqual((await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", LUCA), "watchlist-keys-response")).keys.toSorted(), [sui, gold].toSorted());
    const saved = await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response");
    const { MRDN, CBLT } = story.presaleIds;
    assert.deepEqual(saved.keys, [curve, CBLT, MRDN]);
    // Home keeps an opening round's price private, so the saved coin joins its list when trading starts.
    await admin.query("UPDATE pools SET lifecycle = 'live' WHERE coin_type = $1", [curve]);
    assert.equal((await send("PUT", item(encodeURIComponent(curve)), LUCA)).status, 204);
    const listed = await admin.query(`SELECT c.source_id FROM ${homeListCoinSources()} c WHERE c.source_id = $1`, [curve]);
    assert.deepEqual(listed.rows, [{ source_id: curve }]);
  }));

test("UI-12: refusals: unknown or malformed presale, bad paging, visitors and callers without an account", { skip }, () =>
  withFixture(async ({ story, send }) => {
    await refused(await send("PUT", item(`0x${"cd".repeat(32)}`), KAI), 404, "not_found");
    await refused(await send("PUT", item("0xNOPE"), KAI), 400, "invalid_parameter");
    await refused(await send("DELETE", item("mrdn"), KAI), 400, "invalid_parameter");
    await refused(await send("GET", "/api/social/me/watchlist?limit=0", KAI), 400, "invalid_parameter");
    await refused(await send("GET", "/api/social/me/watchlist?limit=51", KAI), 400, "invalid_parameter");
    await refused(await send("GET", "/api/social/me/watchlist?cursor=nope", KAI), 400, "invalid_parameter");
    await refused(await send("PUT", item(story.presaleIds.MRDN!)), 401, "unauthorized");
    await refused(await send("GET", "/api/social/me/watchlist/ids"), 401, "unauthorized");
    await refused(await send("GET", "/api/social/me/watchlist/keys"), 401, "unauthorized");
    await refused(await send("PUT", item(story.presaleIds.MRDN!), STRANGER), 409, "account_required");
  }));

test("UI-12: the watchlist limit holds under concurrency; a star already there is kept at the limit", { skip }, () =>
  withFixture(async ({ admin, story, send }) => {
    // The fill holds one saved curve coin: the limit counts sales and curve coins together.
    const fill = SOCIAL_WATCHLIST_LIMIT - 2;
    await admin.query(
      `INSERT INTO social_watchlist (account_id, presale_id)
       SELECT $1, '0x' || lpad(to_hex(n), 64, '0') || CASE WHEN n = 1 THEN '::curve::CURVE' ELSE '' END
       FROM generate_series(1, $2::int) AS n`,
      [PRESALE_STORY_ACCOUNTS.kai, fill],
    );
    assert.equal((await send("PUT", item(story.presaleIds.CBLT!), KAI)).status, 204);
    // One slot left, two stars at once: exactly one lands.
    const [a, b] = await Promise.all([send("PUT", item(story.presaleIds.MRDN!), KAI), send("PUT", item(story.presaleIds.TIDE!), KAI)]);
    assert.deepEqual([a.status, b.status].sort(), [204, 422]);
    const loser = a.status === 422 ? a : b;
    await refused(loser, 422, "watchlist_limit");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM social_watchlist WHERE account_id = $1", [PRESALE_STORY_ACCOUNTS.kai])).rows[0].n, SOCIAL_WATCHLIST_LIMIT);
    // At the limit an existing star is still a success.
    assert.equal((await send("PUT", item(story.presaleIds.CBLT!), KAI)).status, 204);
    // The keys read stops at the limit too; the ids read leaves the curve coin out.
    const keys = await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response");
    assert.equal(keys.keys.length, SOCIAL_WATCHLIST_LIMIT);
    const ids = await ok<SocialWatchlistIds>(await send("GET", "/api/social/me/watchlist/ids", KAI), "watchlist-ids-response");
    assert.equal(ids.presale_ids.length, SOCIAL_WATCHLIST_LIMIT - 1);
    // Unlisted stars count in the total but are left out of a page; the curve coin is in neither.
    const page = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?limit=50", KAI), "watchlist-page");
    assert.equal(page.total, SOCIAL_WATCHLIST_LIMIT - 1);
    assert.ok(page.items.length >= 2 && page.items.length <= 50);
  }));

test("A sale followed from the older button is the same follow: its key is listed once and unfollowing takes both away", { skip }, () =>
  withFixture(async ({ admin, story, send }) => {
    const { MRDN, CBLT, SABL } = story.presaleIds;
    const kai = PRESALE_STORY_ACCOUNTS.kai;
    // The story: Kai follows Meridian and Cobalt by the older button.
    await admin.query("UPDATE social_follows SET created_at = now() - CASE target_id WHEN $2 THEN interval '2 hours' ELSE interval '1 hour' END WHERE follower_account_id = $1", [kai, MRDN]);
    for (const id of [MRDN, SABL]) assert.equal((await send("PUT", item(id!), KAI)).status, 204);
    const keys = async () => (await ok<{ keys: string[] }>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response")).keys;
    assert.deepEqual(await keys(), [SABL, CBLT, MRDN]);
    for (const id of [MRDN, CBLT]) assert.equal((await send("DELETE", item(id!), KAI)).status, 204);
    assert.deepEqual(await keys(), [SABL]);
    assert.equal((await admin.query("SELECT target_id FROM social_follows WHERE follower_account_id = $1 AND target_kind = 'presale'", [kai])).rows.map((row) => row.target_id).join(), SABL);
  }));

test("UI-12b (OA-17): include=follows lists the stars, then followed presales not starred, in keyset pages; the list filter stays stars only", { skip }, () =>
  withFixture(async ({ admin, story, send }) => {
    const { MRDN, SABL, CBLT } = story.presaleIds;
    // The story: Kai follows Meridian and Cobalt. Make their order certain: Cobalt is the newer follow.
    await admin.query(
      `UPDATE social_follows SET created_at = now() - CASE target_id WHEN $2 THEN interval '2 hours' ELSE interval '1 hour' END
       WHERE follower_account_id = $1 AND target_kind = 'presale'`,
      [PRESALE_STORY_ACCOUNTS.kai, MRDN],
    );
    for (const id of [MRDN, SABL]) assert.equal((await send("PUT", item(id!), KAI)).status, 204);
    const shown = (page: SocialWatchlistPage) => page.items.map((row) => [row.presale.name, row.starred, row.followed]);

    // The design's card: Sable and Meridian starred (newest first), then Cobalt followed; Meridian counted once.
    const card = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows", KAI), "watchlist-page");
    assert.deepEqual(shown(card), [["Sable", true, true], ["Meridian", true, true], ["Cobalt", false, true]]);
    assert.equal(card.total, 3);
    assert.equal(card.next_cursor, null);
    // The presale list's filter: the stars only (each still says whether it is followed).
    const stars = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist", KAI), "watchlist-page");
    assert.deepEqual(shown(stars), [["Sable", true, true], ["Meridian", true, true]]);
    assert.equal(stars.total, 2);

    // Keyset pages of one cross from the stars into the follows; of two, the second page starts the follows.
    const names: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const body: SocialWatchlistPage = await ok<SocialWatchlistPage>(
        await send("GET", `/api/social/me/watchlist?include=follows&limit=1${cursor ? `&cursor=${cursor}` : ""}`, KAI),
        "watchlist-page",
      );
      names.push(...body.items.map((row) => row.presale.name));
      assert.equal(body.total, 3);
      cursor = body.next_cursor;
      if (!cursor) break;
    }
    assert.deepEqual(names, ["Sable", "Meridian", "Cobalt"]);
    const two = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows&limit=2", KAI), "watchlist-page");
    const rest = await ok<SocialWatchlistPage>(await send("GET", `/api/social/me/watchlist?include=follows&limit=2&cursor=${two.next_cursor}`, KAI), "watchlist-page");
    assert.deepEqual(shown(rest), [["Cobalt", false, true]]);
    assert.equal(rest.next_cursor, null);

    // After the last star the next page starts the follows; a followed presale's cursor belongs to include=follows reads.
    const lastStar = (await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows&limit=2", KAI), "watchlist-page")).next_cursor!;
    const intoFollows = await ok<SocialWatchlistPage>(await send("GET", `/api/social/me/watchlist?include=follows&limit=1&cursor=${lastStar}`, KAI), "watchlist-page");
    assert.deepEqual(shown(intoFollows), [["Cobalt", false, true]]);
    const meridianCursor = (await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows&limit=1", KAI), "watchlist-page")).next_cursor;
    const cobaltCursor = (await ok<SocialWatchlistPage>(
      await send("GET", `/api/social/me/watchlist?include=follows&limit=2&cursor=${meridianCursor}`, KAI),
      "watchlist-page",
    )).next_cursor;
    assert.equal(cobaltCursor, null);
    const followedCursor = Buffer.from(JSON.stringify([String(Date.now() * 1_000), CBLT, "f"])).toString("base64url");
    await refused(await send("GET", `/api/social/me/watchlist?cursor=${followedCursor}`, KAI), 400, "invalid_parameter");
    await refused(await send("GET", "/api/social/me/watchlist?include=stars", KAI), 400, "invalid_parameter");

    // There is one follow: letting go of Meridian takes it off both lists.
    assert.equal((await send("DELETE", item(MRDN!), KAI)).status, 204);
    const saved = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist", KAI), "watchlist-page");
    assert.deepEqual(shown(saved), [["Sable", true, true]]);
    assert.equal(saved.total, 1);
    const keys = await ok<SocialWatchlistKeys>(await send("GET", "/api/social/me/watchlist/keys", KAI), "watchlist-keys-response");
    assert.deepEqual(keys.keys, [SABL, CBLT]);
    const unstarred = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows", KAI), "watchlist-page");
    assert.deepEqual(shown(unstarred), [["Sable", true, true], ["Cobalt", false, true]]);
    assert.equal(unstarred.total, 2);
    // Unfollowing a presale not starred takes it out.
    await admin.query("DELETE FROM social_follows WHERE follower_account_id = $1 AND target_kind = 'presale' AND target_id = $2", [PRESALE_STORY_ACCOUNTS.kai, CBLT]);
    const unfollowed = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows", KAI), "watchlist-page");
    assert.deepEqual(shown(unfollowed), [["Sable", true, true]]);
    assert.equal(unfollowed.total, 1);
    // Luca follows nothing and starred nothing: an empty card with its total.
    const empty = await ok<SocialWatchlistPage>(await send("GET", "/api/social/me/watchlist?include=follows", LUCA), "watchlist-page");
    assert.deepEqual([empty.items, empty.total, empty.next_cursor], [[], 0, null]);
  }));
