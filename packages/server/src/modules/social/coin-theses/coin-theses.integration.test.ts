import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import {
  SOCIAL_COIN_THESIS_ELIGIBILITY_PATH,
  coinThesesPageSchema,
  coinThesisEligibilitySchema,
  coinThesisSchema,
  socialCoinThesesPath,
  socialCoinThesisEligibilityPath,
  socialThesesFollowingPath,
  socialThesisFeedPath,
  socialThesisHoldingsPath,
  socialThesisPath,
  thesisEntryId,
  thesisFeedSchema,
  thesisHoldingsSchema,
  thesisPostedSchema,
  thesisTurnSchema,
  type CoinThesesPage,
  type CoinThesis,
  type CoinThesisEligibility,
  type CoinThesisSharedStamp,
  type CoinThesisStamp,
  type ThesisFeed,
  type ThesisHoldings,
  type ThesisPosition,
} from "@blast/core/modules/social/contracts/coin-theses.ts";
import { SOCIAL_CONFIG_DEFAULTS } from "@blast/core/modules/social/contracts/config.ts";
import { socialReactionPath } from "@blast/core/modules/social/contracts/item-routes.ts";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialPostRoutes } from "@blast/server/modules/social/posts/route.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { seedChainRead, type ChainActivityRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { createSocialCoinThesesRoutes } from "./route.ts";
import { walletsDigest } from "./stamp.ts";

/**
 * Theses on a listed coin over a disposable database with the fixture `chain_read_v1`: posts through the kit as
 * `blast_web` on the primary, the list and eligibility as `blast_replica`, as in production. The coin is a tracked
 * pool's (`trackedPoolCoins`), so it is listed without any seeded sale.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-coin-theses-app";
const PEPPER = "social-coin-theses-fixture-pepper-0123456789";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 8, statementTimeoutMs: 10_000 };
const NOW = Date.now();
const COIN = trackedPoolCoins()[0]!.coinType;
const OTHER_COIN = `${hex("0e7")}::coin::OTHER`;
const QUOTE = `${hex("2")}::usdc::USDC`;
const A = { maya: uuid(0xa01), nova: uuid(0xa02), kai: uuid(0xa03), leo: uuid(0xa04) } as const;
const W = { maya: hex("aa01"), nova: hex("aa02"), kai: hex("aa03"), kaiNew: hex("aa13"), leo: hex("aa04") } as const;
const did = (callsign: string) => `did:privy:coin-theses-${callsign}`;

function bearer(subject: string): string {
  const now = Math.floor(Date.now() / 1_000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: now + 3_600, iat: now - 60, iss: "privy.io", sid: "s-1", sub: subject });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `Bearer ${header}.${payload}.${signature.toString("base64url")}`;
}

let activitySlot = 0;
function trade(actor: string, coinType: string, timestampMs: number, kind = "trade_buy"): ChainActivityRow {
  activitySlot += 1;
  return {
    checkpoint: 70_000 + activitySlot, tx_slot: 0, event_slot: 0, part: 0, timestamp_ms: timestampMs, digest: `Th${activitySlot}`.padEnd(44, "1"),
    kind, product: "market", actor, tx_sender: actor, presale_id: null, coin_type: coinType, quote_type: QUOTE,
    quote_amount: "1000000", coin_amount: "5000", quote_refund: null, usd_value: "1", usd_price_as_of_ms: timestampMs,
    venue: "cetus", participants_after: null, total_commitments_after: null,
  };
}

type Fixture = Readonly<{
  /** The wallets each read of the authors' profits named. */
  profitsAsked: readonly (readonly string[])[];
  admin: Pool;
  web: Pool;
  post(callsign: string, body: unknown, options?: Readonly<{ perCoinHour?: number }>): Promise<Response>;
  /** `null` asks only when the caller may post next. */
  eligibility(callsign: string, coin?: string | null, options?: Readonly<{ rowsPerWallet?: number }>): Promise<Response>;
  list(query: Readonly<{ author?: string; before?: string }>): Promise<CoinThesesPage>;
  hold(owner: string, balance: string): Promise<void>;
  /** Six hours pass: every thesis is that much older, so its author may post again. */
  later(): Promise<void>;
  feed(query: Parameters<typeof socialThesisFeedPath>[1] & Readonly<{ feed?: "top" | "new" }>): Promise<ThesisFeed>;
  /** What a reader, or somebody signed out, is told of these theses' authors. */
  holdings: (thesisIds: readonly string[], reader?: string) => Promise<ThesisHoldings["holdings"]>;
  /** What each of them says of its position, or null, by the read that asks for nothing else. */
  positions: (thesisIds: readonly string[], reader?: string) => Promise<readonly (ThesisPosition | null)[]>;
  following(callsign: string, coin?: string): Promise<ThesisFeed>;
  like(method: "PUT" | "DELETE", callsign: string, thesisId: string): Promise<number>;
  remove(callsign: string, thesisId: string): Promise<number>;
  sync(owner: string): Promise<void>;
  account(id: string, callsign: string, wallet: string): Promise<void>;
  thesis(id: string, author: string, createdMs: number, extra?: Readonly<{ balance?: string; digest?: string }>): Promise<void>;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const replicaPool = createRuntimePool(urlAs(database.url, "blast_replica"), POOL, "coin-theses-replica");
  const webPool = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "coin-theses-web");
  const since = new Date(NOW - 30 * 86_400_000).toISOString();
  const account = async (id: string, callsign: string, wallet: string) => {
    await admin.query(
      `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, x_subject, x_handle, privacy, sharing_since, onboarded_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'public', $7, $7)`,
      [id, did(callsign), callsign, callsign, `x-${callsign}`, `${callsign}_x`, since],
    );
    await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, $3)", [wallet, id, since]);
  };
  const sync = async (owner: string) => {
    await admin.query("INSERT INTO blast_infra_fixture.wallet_sync (owner, timestamp_ms) VALUES ($1, $2) ON CONFLICT DO NOTHING", [owner, NOW - 1_000]);
  };
  const hold = async (owner: string, balance: string) => {
    await admin.query("DELETE FROM blast_infra_fixture.coin_balances WHERE owner = $1 AND coin_type = $2", [owner, COIN]);
    await seedChainRead(admin, { coin_balances: [{ coin_type: COIN, owner, balance, updated_checkpoint: 60_000 }] });
  };
  for (const [name, id] of Object.entries(A)) {
    await account(id, name, W[name as keyof typeof W]);
    await sync(W[name as keyof typeof W]);
  }
  const accounts = new PostgresSocialAccounts(() => webPool);
  const kit = createSocialRouteKit({
    tradingVisible: () => true,
    expectedOrigin: ORIGIN,
    verifyAccessToken: createPrivyTokenVerifier({ appId: APP_ID, verificationKey: keys.publicKey.export({ format: "pem", type: "spki" }).toString() }),
    limiter: new PostgresRateLimitEnforcer({ pool: webPool, subjectPepper: PEPPER }),
    accounts,
    primary: () => webPool,
  });
  const routes = (options: Readonly<{ perCoinHour?: number; rowsPerWallet?: number }> = {}) => createSocialCoinThesesRoutes({
    kit,
    database: () => autocommitReader(replicaPool, "social"),
    primary: () => autocommitReader(webPool, "social"),
    wallets: accounts,
    authorWallets: new PostgresSocialAccounts(() => replicaPool),
    findBlockedTerm: async () => null,
    profits: async (_coin, wallets) => { asked.push([...wallets].sort()); return new Map(wallets.map((wallet) => [wallet, { checkpoint: PROFITS_OF, traded: true, balance: "1000", boughtUsd: "10", profitUsd: "5" }])); },
    perCoinHour: options.perCoinHour ?? 60,
    rowsPerWallet: options.rowsPerWallet,
  });
  const asked: string[][] = [];
  const standard = routes();
  const posts = createSocialPostRoutes({ kit, database: () => autocommitReader(replicaPool, "social"), config: async () => SOCIAL_CONFIG_DEFAULTS });
  try {
    await run({
      profitsAsked: asked,
      admin,
      web: webPool,
      account,
      sync,
      hold,
      later: async () => { await admin.query("UPDATE social_coin_theses SET created_at = created_at - interval '6 hours'"); },
      // A fresh route each time, so no answer comes from the process cache.
      feed: async ({ feed = "new", ...query }) => {
        const response = await routes().LIST(new Request(`${ORIGIN}${socialThesisFeedPath(feed, query)}`), testClient());
        assert.equal(response.headers.get("cache-control"), "public, s-maxage=10", await response.clone().text());
        return thesisFeedSchema.parse(await response.json());
      },
      holdings: async (thesisIds, reader) => {
        const response = await standard.HOLDINGS(new Request(`${ORIGIN}${socialThesisHoldingsPath(thesisIds)}`, { headers: reader ? { authorization: bearer(did(reader)) } : {} }), testClient());
        assert.equal(response.headers.get("cache-control"), "private, no-store", await response.clone().text());
        return thesisHoldingsSchema.parse(await response.json()).holdings;
      },
      positions: async (thesisIds, reader) => {
        const response = await standard.HOLDINGS(new Request(`${ORIGIN}${socialThesisHoldingsPath(thesisIds, "positions")}`, { headers: reader ? { authorization: bearer(did(reader)) } : {} }), testClient());
        assert.equal(response.headers.get("cache-control"), "private, no-store", await response.clone().text());
        const { positions, holdings } = thesisHoldingsSchema.parse(await response.json());
        assert.deepEqual(holdings, {}, "only the positions were asked for");
        return thesisIds.map((id) => positions![id] ?? null);
      },
      following: async (callsign, coin) => {
        const response = await standard.FOLLOWING(new Request(`${ORIGIN}${socialThesesFollowingPath({ coin })}`, { headers: { authorization: bearer(did(callsign)) } }), testClient());
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        return thesisFeedSchema.parse(await response.json());
      },
      like: async (method, callsign, thesisId) => (await posts.reaction[method](new Request(`${ORIGIN}${socialReactionPath(thesisEntryId(thesisId), "rocket")}`, {
        method, headers: { authorization: bearer(did(callsign)), origin: ORIGIN },
      }), testClient())).status,
      remove: async (callsign, thesisId) => (await standard.DELETE(new Request(`${ORIGIN}${socialThesisPath(thesisId)}`, {
        method: "DELETE", headers: { authorization: bearer(did(callsign)), origin: ORIGIN },
      }), testClient())).status,
      post: (callsign, body, options) => (options ? routes(options) : standard).CREATE(new Request(`${ORIGIN}/api/social/me/home/theses`, {
        method: "POST",
        headers: { authorization: bearer(did(callsign)), origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify(body),
      }), testClient()),
      eligibility: (callsign, coin = COIN, options) => (options ? routes(options) : standard).ELIGIBILITY(new Request(`${ORIGIN}${coin === null ? SOCIAL_COIN_THESIS_ELIGIBILITY_PATH : socialCoinThesisEligibilityPath(coin)}`, {
        headers: { authorization: bearer(did(callsign)) },
      }), testClient()),
      list: async (query) => {
        const response = await standard.LIST(new Request(`${ORIGIN}${socialCoinThesesPath(COIN, query)}`), testClient());
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "public, s-maxage=10");
        return coinThesesPageSchema.parse(await response.json());
      },
      thesis: async (id, author, createdMs, extra = {}) => {
        await admin.query(
          `INSERT INTO social_coin_theses (thesis_id, coin_type, author_account_id, text, created_at, eligibility, wallets_digest,
             as_of_checkpoint, as_of_ms, balance_atoms, decimals, basis_complete)
           VALUES ($1, $2, $3, $4, 'epoch'::timestamptz + $5::bigint * interval '1 millisecond', 'holds', $6, 1, 1, $7, 9, false)`,
          [id, COIN, author, `Thesis ${id.slice(-3)}`, createdMs, extra.digest ?? "x", extra.balance ?? "1"],
        );
      },
    });
  } finally {
    await Promise.all([admin.end(), replicaPool.end(), webPool.end()]);
    await database.drop();
  }
}

const created = async (response: Response): Promise<CoinThesis> => {
  assert.equal(response.status, 201, await response.clone().text());
  return coinThesisSchema.parse(await response.json());
};
/** A stamp that must carry a shared position. */
const figures = (stamp: CoinThesisStamp | null): CoinThesisSharedStamp => {
  assert.ok(stamp?.position === "shared", JSON.stringify(stamp));
  return stamp;
};
const refusal = async (response: Response) => ({ status: response.status, ...((await response.json()) as { error: { code: string; reason?: string; next_at_ms?: number } }).error });

test("two posts keep two stamps; the list shows each author's newest with its earlier count and nobody's position", { skip }, () =>
  withFixture(async ({ admin, post, list, positions, hold, later }) => {
    await hold(W.maya, "1000");
    const first = await created(await post("maya", { coin_type: COIN, text: "Volume is real" }));
    assert.deepEqual([first.author.callsign, figures(first.stamp).eligibility, figures(first.stamp).balance_atoms, first.live], ["maya", "holds", "1000", { state: "still_holds" }]);
    assert.equal(figures(first.stamp).basis_complete, false);
    await hold(W.maya, "400");
    await later();
    const second = await created(await post("maya", { coin_type: COIN, text: "Trimmed, still in" }));
    assert.equal(figures(second.stamp).balance_atoms, "400");
    const stored = await admin.query<{ balance_atoms: string; wallets_digest: string }>(
      "SELECT balance_atoms::text, wallets_digest FROM social_coin_theses WHERE author_account_id = $1 ORDER BY created_at", [A.maya]);
    assert.deepEqual(stored.rows.map((row) => row.balance_atoms), ["1000", "400"], "each post froze its own stamp");
    assert.ok(stored.rows.every((row) => row.wallets_digest === walletsDigest([W.maya])));

    const page = await list({});
    assert.deepEqual(page.theses.map((thesis) => [thesis.thesis_id, thesis.earlier_count, shown(thesis)]), [[second.thesis_id, 1, HIDDEN]]);
    const own = await list({ author: "maya" });
    assert.deepEqual(own.theses.map((thesis) => [thesis.text, shown(thesis)]), [["Trimmed, still in", HIDDEN], ["Volume is real", HIDDEN]]);
    // Each against its own stamp, and no trade says where the 600 went.
    await hold(W.maya, "0");
    assert.deepEqual(await positions([second.thesis_id, first.thesis_id]), [{ state: "left" }, { state: "left" }]);
    assert.equal(own.theses.some((thesis) => "earlier_count" in thesis), false);
  }));

test("a thesis answers with the identity the list shows: no X handle for an author who hides it", { skip }, () =>
  withFixture(async ({ admin, post, list, hold, later }) => {
    await hold(W.maya, "1000");
    const open = await created(await post("maya", { coin_type: COIN, text: "Volume is real" }));
    assert.deepEqual([open.author.x_handle, open.author.verified], ["maya_x", true]);
    await admin.query("UPDATE social_accounts SET hide_x = true WHERE account_id = $1", [A.maya]);
    await later();
    const hidden = await created(await post("maya", { coin_type: COIN, text: "Still in" }));
    assert.deepEqual(hidden.author, { ...open.author, x_handle: null });
    assert.deepEqual((await list({})).theses[0]!.author, hidden.author);
  }));

test("one thesis per person every 6 hours, on any coin and even after deleting it; the coin's hourly cap is exact", { skip }, () =>
  withFixture(async ({ admin, web, post, hold, remove, eligibility, later }) => {
    for (const wallet of [W.maya, W.nova, W.kai]) await hold(wallet, "10");
    const turn = async () => thesisTurnSchema.parse(await (await eligibility("maya", null)).json()).next_at_ms;
    assert.equal(await turn(), null);
    const first = await created(await post("maya", { coin_type: COIN, text: "Volume is real" }));
    const next = first.created_at_ms + 6 * 3_600_000;
    assert.equal(await turn(), next);
    assert.equal(await remove("nova", first.thesis_id), 403);
    assert.deepEqual([await remove("maya", first.thesis_id), await remove("maya", first.thesis_id)], [204, 204]);
    await seedChainRead(admin, { activity: [trade(W.maya, COIN, NOW - 60_000)] });
    assert.deepEqual(await refusal(await post("maya", { coin_type: COIN, text: "One more" })),
      { status: 429, code: "thesis_limit", message: "You can post one thesis every 6 hours.", next_at_ms: next });
    await later();
    assert.equal(await turn(), null);
    await created(await post("maya", { coin_type: COIN, text: "One more" }));

    await created(await post("nova", { coin_type: COIN, text: "Me too" }, { perCoinHour: 2 }));
    const busy = await post("kai", { coin_type: COIN, text: "And me" }, { perCoinHour: 2 });
    assert.equal(busy.status, 429);
    assert.ok(busy.headers.has("retry-after"));
    assert.equal((await refusal(busy)).code, "coin_busy");
    await assert.rejects(web.query("UPDATE social_coin_theses SET posted_price_usd = 1"), { code: "42501" }, "the posting price is written once");
  }));

test("posts at once: six accounts against a coin cap of 3 store exactly 3; one account's five store exactly 1", { skip }, () =>
  withFixture(async ({ admin, post, hold, sync, account }) => {
    const crowd: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const callsign = `rush_${n}`;
      const wallet = hex(`bb0${n}`);
      await account(uuid(0xf00 + n), callsign, wallet);
      await sync(wallet);
      await hold(wallet, "10");
      crowd.push(callsign);
    }
    const codes = async (responses: readonly Response[]) => Promise.all(responses.map(async (response) =>
      response.status === 201 ? "201" : (await refusal(response)).code));
    const tally = (values: readonly string[]) => Object.fromEntries([...new Set(values)].sort().map((value) => [value, values.filter((v) => v === value).length]));

    const coinRace = await codes(await Promise.all(crowd.map((callsign) => post(callsign, { coin_type: COIN, text: `Racing ${callsign}` }, { perCoinHour: 3 }))));
    assert.deepEqual(tally(coinRace), { "201": 3, coin_busy: 3 });

    await admin.query("DELETE FROM social_coin_theses");
    await hold(W.maya, "10");
    const accountRace = await codes(await Promise.all(Array.from({ length: 5 }, (_, n) => post("maya", { coin_type: COIN, text: `Burst ${n}` }))));
    assert.deepEqual(tally(accountRace), { "201": 1, thesis_limit: 4 });
    const stored = await admin.query("SELECT 1 FROM social_coin_theses WHERE author_account_id = $1", [A.maya]);
    assert.equal(stored.rowCount, 1);
  }));

test("as blast_web a thesis's text and stamp can't change and nothing is deleted; moderation columns can", { skip }, () =>
  withFixture(async ({ web, post, hold }) => {
    await hold(W.maya, "10");
    const thesis = await created(await post("maya", { coin_type: COIN, text: "Immutable" }));
    for (const statement of [
      "UPDATE social_coin_theses SET balance_atoms = 1 WHERE thesis_id = $1",
      "UPDATE social_coin_theses SET text = 'Edited' WHERE thesis_id = $1",
      "DELETE FROM social_coin_theses WHERE thesis_id = $1",
    ]) await assert.rejects(web.query(statement, [thesis.thesis_id]), { code: "42501" }, statement);
    const removed = await web.query(
      "UPDATE social_coin_theses SET state = 'removed', removed_at = now(), removed_by = 'operator', removal_reason = 'spam' WHERE thesis_id = $1",
      [thesis.thesis_id]);
    assert.equal(removed.rowCount, 1);
  }));

test("a past trader with no balance is eligible as traded; a full probe window is unknown; no trade is not_found_trade", { skip }, () =>
  withFixture(async ({ eligibility, post, admin }) => {
    const read = async (response: Response) => { assert.equal(response.status, 200); return coinThesisEligibilitySchema.parse(await response.json()) as CoinThesisEligibility; };
    assert.deepEqual(await read(await eligibility("nova")), { coin_type: COIN, eligible: false, reason: "not_found_trade", stamp: null });
    await seedChainRead(admin, { activity: [trade(W.nova, COIN, NOW - 40 * 86_400_000, "trade_sell")] });
    const traded = await read(await eligibility("nova"));
    assert.deepEqual([traded.eligible, traded.reason, figures(traded.stamp).eligibility, figures(traded.stamp).balance_atoms], [true, "traded", "traded", "0"]);
    // Two newer rows of another coin fill a one-row window before the trade.
    await seedChainRead(admin, { activity: [trade(W.nova, OTHER_COIN, NOW - 2_000), trade(W.nova, OTHER_COIN, NOW - 1_000)] });
    assert.equal((await read(await eligibility("nova", COIN, { rowsPerWallet: 1 }))).reason, "unknown");
    assert.equal((await read(await eligibility("nova"))).reason, "traded");
    const posted = await created(await post("nova", { coin_type: COIN, text: "Sold too early" }));
    assert.deepEqual([figures(posted.stamp).eligibility, figures(posted.stamp).balance_atoms, posted.live], ["traded", "0", null]);
    // A coin that is not a tracked pool's is not found.
    assert.equal((await eligibility("nova", OTHER_COIN)).status, 404);
  }));

test("a presale's coin takes theses once it trades, and not before", { skip }, () =>
  withFixture(async ({ admin, eligibility, post }) => {
    const [presaleId, digest] = [hex("5a1e"), "Pr1".padEnd(44, "1")];
    await seedChainRead(admin, {
      presales: [{
        presale_id: presaleId, sale_token: OTHER_COIN, quote_type: QUOTE, sale_symbol: "OTHER", sale_name: "Other", sale_icon_url: "https://cdn.blast.fun/OTHER.png", sale_decimals: 9,
        quote_symbol: "USDC", quote_decimals: 6, lifecycle: "funded", start_ms: 0, end_ms: 0, raise_target: "1000", min_commitment: "1", wallet_cap: null,
        total_commitments: "1000", participants: 1, venue: "cetus", pool_id: hex("b00"), updated_checkpoint: 1,
      }],
      presale_lifecycle: [{ presale_id: presaleId, state: "migrated", digest, timestamp_ms: NOW - 86_400_000, checkpoint: 40_000 }],
      coin_balances: [{ coin_type: OTHER_COIN, owner: W.maya, balance: "1000", updated_checkpoint: 60_000 }],
    });
    assert.equal((await eligibility("maya", OTHER_COIN)).status, 404);
    await admin.query("UPDATE blast_infra_fixture.presales SET lifecycle = 'migrated' WHERE presale_id = $1", [presaleId]);
    const gate = coinThesisEligibilitySchema.parse(await (await eligibility("maya", OTHER_COIN)).json());
    assert.deepEqual([gate.eligible, gate.reason], [true, "holds"]);
    const posted = await created(await post("maya", { coin_type: OTHER_COIN, text: "In since the sale" }));
    assert.equal(figures(posted.stamp).balance_atoms, "1000");
  }));

test("a launch's coin takes theses on its live curve and after it graduates, and not in its opening round", { skip }, () =>
  withFixture(async ({ admin, eligibility, post, later }) => {
    const [curve, vault] = [`blast_curve:${hex("c701")}`, hex("fa01")];
    await admin.query("INSERT INTO blast_infra_fixture.coin_metadata (coin_type, name, symbol, decimals) VALUES ($1, 'Other', 'OTHER', 9), ($2, 'USDC', 'USDC', 6) ON CONFLICT DO NOTHING", [OTHER_COIN, QUOTE]);
    await admin.query(
      `INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms, quote_reserve, params)
       VALUES ($1, 'blast_curve', $2, $3, 'opening_round', 41000, $4, '7000000000', '{}')`, [curve, OTHER_COIN, QUOTE, NOW - 86_400_000]);
    await seedChainRead(admin, { coin_balances: [{ coin_type: OTHER_COIN, owner: W.maya, balance: "1000", updated_checkpoint: 60_000 }] });
    assert.equal((await eligibility("maya", OTHER_COIN)).status, 404);
    await admin.query("UPDATE pools SET lifecycle = 'live' WHERE pool_key = $1", [curve]);
    const early = await created(await post("maya", { coin_type: OTHER_COIN, text: "In on the curve" }));
    assert.deepEqual([figures(early.stamp).eligibility, figures(early.stamp).balance_atoms], ["holds", "1000"]);

    await admin.query("UPDATE pools SET lifecycle = 'migrated' WHERE pool_key = $1", [curve]);
    await admin.query(
      `INSERT INTO blast_infra_fixture.vaults (vault_id, origin_kind, origin_id, meme_type, venue_type, venue, pool_id, quote_type, created_checkpoint, created_tx_slot)
       VALUES ($1, 'launch', $1, $2, $3, 'cetus', $1, $4, 42000, 0)`, [vault, OTHER_COIN, `${hex("f")}::cetus::Venue`, QUOTE]);
    await later();
    await created(await post("maya", { coin_type: OTHER_COIN, text: "Still in after it graduated" }));
  }));

test("one ready wallet plus one with no sync row: eligibility is syncing, a post is 503, and no position is said", { skip }, () =>
  withFixture(async ({ admin, eligibility, post, positions, sync, hold, thesis }) => {
    await hold(W.kai, "1000");
    await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, now())", [W.kaiNew, A.kai]);
    const gate = coinThesisEligibilitySchema.parse(await (await eligibility("kai")).json());
    assert.deepEqual([gate.eligible, gate.reason, gate.stamp], [false, "syncing", null]);
    assert.deepEqual(await refusal(await post("kai", { coin_type: COIN, text: "Too early" })), { status: 503, code: "position_syncing", message: "Your wallets are still syncing." });
    // A thesis stamped over both wallets: only the missing sync row keeps the position back.
    await thesis(uuid(0xb01), A.kai, NOW - 5_000, { balance: "1000", digest: walletsDigest([W.kai, W.kaiNew]) });
    await admin.query("UPDATE social_account_wallets SET verified_at = to_timestamp(0) WHERE account_id = $1", [A.kai]);
    assert.deepEqual(await positions([uuid(0xb01)]), [null]);
    await sync(W.kaiNew);
    assert.deepEqual(await positions([uuid(0xb01)]), [{ state: "holds" }]);
  }));

const PRIVATE = { position: "private" } as const;
/** What a thesis shows besides its own id, time and text. */
const shown = ({ stamp, live }: CoinThesis) => ({ stamp, live });
/** What every list says of a position. */
const HIDDEN = { stamp: PRIVATE, live: null };
const setPortfolio = (admin: Pool, account: string, visible: boolean) =>
  admin.query("UPDATE social_accounts SET portfolio_public = $2 WHERE account_id = $1", [account, visible]);

test("an author who shares no wallet posts without a position, and the list answers the same as their balance moves", { skip }, () =>
  withFixture(async ({ admin, eligibility, post, list, positions, hold, later }) => {
    await setPortfolio(admin, A.maya, false);
    await hold(W.maya, "1000");
    const gate = async () => coinThesisEligibilitySchema.parse(await (await eligibility("maya")).json());
    assert.deepEqual(await gate(), { coin_type: COIN, eligible: true, reason: "holds", stamp: PRIVATE });
    const holding = await created(await post("maya", { coin_type: COIN, text: "Still early" }));
    assert.deepEqual(shown(holding), HIDDEN);
    const before = await list({ author: "maya" });

    await hold(W.maya, "7");
    assert.deepEqual((await list({ author: "maya" })).theses, before.theses);
    await hold(W.maya, "0");
    await seedChainRead(admin, { activity: [trade(W.maya, COIN, NOW - 60_000, "trade_sell")] });
    assert.deepEqual((await list({ author: "maya" })).theses, before.theses);
    assert.equal((await gate()).reason, "traded", "the author's own read gives the reason");
    await later();
    const past = await created(await post("maya", { coin_type: COIN, text: "Still early" }));
    assert.deepEqual({ ...past, thesis_id: holding.thesis_id, created_at_ms: holding.created_at_ms }, holding, "both posts answer alike");
    await admin.query("DELETE FROM blast_infra_fixture.wallet_sync WHERE owner = $1", [W.maya]);
    assert.deepEqual((await list({ author: "maya" })).theses.map(shown), [shown(past), shown(holding)]);

    const { rows } = await admin.query("SELECT * FROM social_coin_theses WHERE author_account_id = $1", [A.maya]);
    assert.equal(rows.length, 2);
    for (const row of rows) {
      for (const column of ["eligibility", "wallets_digest", "as_of_checkpoint", "as_of_ms", "balance_atoms", "decimals", "supply_atoms", "price_usd"]) {
        assert.equal(row[column], null, column);
      }
    }
    // Sharing later adds no position to a thesis posted without one.
    await setPortfolio(admin, A.maya, true);
    assert.deepEqual(await positions([past.thesis_id, holding.thesis_id]), [null, null]);
  }));

test("a stored position is private while its author shares no wallet, and reads again once they do", { skip }, () =>
  withFixture(async ({ admin, post, list, positions, hold }) => {
    await hold(W.maya, "1000");
    const posted = await created(await post("maya", { coin_type: COIN, text: "Volume is real" }));
    const current = () => positions([posted.thesis_id]);
    const open = [{ state: "holds" }];
    assert.deepEqual(await current(), open);
    assert.deepEqual((await list({})).theses.map(shown), [HIDDEN], "never in a list");
    await setPortfolio(admin, A.maya, false);
    assert.deepEqual(await current(), [null], "portfolio hidden");
    await setPortfolio(admin, A.maya, true);
    assert.deepEqual(await current(), open);
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [A.maya]);
    assert.deepEqual(await current(), [null], "account private");
  }));

test("with some wallets shared, the public answer reads those alone", { skip }, () =>
  withFixture(async ({ admin, eligibility, post, positions, hold, sync }) => {
    // Linked, and named only from tomorrow: the account holds it and does not share it yet.
    await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, now() + interval '1 day')", [W.kaiNew, A.kai]);
    await sync(W.kaiNew);
    await hold(W.kaiNew, "5000");
    const gate = coinThesisEligibilitySchema.parse(await (await eligibility("kai")).json());
    const posted = await created(await post("kai", { coin_type: COIN, text: "Watching" }));
    assert.deepEqual([gate.eligible, gate.reason], [true, "holds"]);
    assert.deepEqual([figures(posted.stamp).balance_atoms, figures(posted.stamp).eligibility, posted.live], ["0", null, null]);
    assert.deepEqual(gate.stamp, posted.stamp, "the author sees the stamp the post carries");
    const stored = await admin.query("SELECT wallets_digest FROM social_coin_theses WHERE author_account_id = $1", [A.kai]);
    assert.equal(stored.rows[0].wallets_digest, walletsDigest([W.kai]));

    const current = () => positions([posted.thesis_id]);
    assert.deepEqual(await current(), [null], "none at the post and none now");
    await hold(W.kaiNew, "1");
    assert.deepEqual(await current(), [null]);
    await admin.query("DELETE FROM blast_infra_fixture.wallet_sync WHERE owner = $1", [W.kaiNew]);
    await hold(W.kai, "10");
    assert.deepEqual(await current(), [{ state: "holds" }], "the other wallet's sync does not hold it back");
    // Sharing the second wallet changes the set.
    await sync(W.kaiNew);
    await admin.query("UPDATE social_account_wallets SET verified_at = now() - interval '1 minute' WHERE address = $1", [W.kaiNew]);
    assert.deepEqual(await current(), [null]);
  }));

test("a stored position is shown only while its author shares exactly the wallets it was stamped from", { skip }, () =>
  withFixture(async ({ admin, post, positions, hold, sync, later }) => {
    const third = hex("aa23");
    const link = (address: string) => admin.query(
      "INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, now() - interval '1 minute')", [address, A.kai]);
    const unlink = (address: string) => admin.query("DELETE FROM social_account_wallets WHERE address = $1", [address]);
    const holds = [{ state: "holds" }];
    const hidden = [null];
    await Promise.all([sync(W.kaiNew), sync(third)]);
    await hold(W.kai, "10");
    await hold(W.kaiNew, "30");
    await hold(third, "10");

    const alone = await created(await post("kai", { coin_type: COIN, text: "From one wallet" }));
    let current = () => positions([alone.thesis_id]);
    assert.equal(figures(alone.stamp).balance_atoms, "10");
    assert.deepEqual(await current(), holds);
    await link(W.kaiNew);
    assert.deepEqual(await current(), hidden, "one more wallet shared");
    await unlink(W.kaiNew);
    assert.deepEqual(await current(), holds, "the stamped set again");
    await link(third);
    await unlink(W.kai);
    assert.deepEqual(await current(), hidden, "another wallet in its place");

    await unlink(third);
    await Promise.all([link(W.kai), link(W.kaiNew)]);
    await later();
    const both = await created(await post("kai", { coin_type: COIN, text: "From two wallets" }));
    current = () => positions([both.thesis_id]);
    assert.equal(figures(both.stamp).balance_atoms, "40");
    assert.deepEqual(await current(), holds);
    await admin.query("UPDATE social_account_wallets SET verified_at = now() + interval '1 day' WHERE address = $1", [W.kaiNew]);
    assert.deepEqual(await current(), hidden, "linked, not shared yet");
    await admin.query("UPDATE social_account_wallets SET verified_at = now() - interval '1 minute' WHERE address = $1", [W.kaiNew]);
    assert.deepEqual(await current(), holds);
    // A second account claims the address, so it is shared by neither.
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ($1, $2)", [did("nova"), W.kaiNew]);
    assert.deepEqual(await current(), hidden, "claimed by two accounts");
    await later();
    const remaining = await created(await post("kai", { coin_type: COIN, text: "From the one left" }));
    assert.deepEqual([figures(remaining.stamp).balance_atoms, figures(remaining.stamp).eligibility, remaining.live], ["10", "holds", { state: "still_holds" }]);
    assert.deepEqual(await positions([remaining, both, alone].map((thesis) => thesis.thesis_id)), [...holds, ...hidden, ...hidden], "each thesis by its own set, and none from before its wallet was linked again");
  }));

test("0223 keeps a position whole or absent, clears one stamped before it, and refuses to roll back over an absent one", { skip }, () =>
  withFixture(async ({ admin, thesis }) => {
    const migration = (direction: "up" | "down") => readFile(
      new URL(`../../../../../core/src/modules/database/migrations/0223_social_coin_theses_private_position.${direction}.sql`, import.meta.url), "utf8");
    const apply = async (sql: string) => {
      const client = await admin.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    };
    await thesis(uuid(0xb11), A.maya, NOW - 5_000, { balance: "1000" });
    for (const change of ["balance_atoms = NULL", "wallets_digest = NULL", "eligibility = NULL", "as_of_ms = NULL"]) {
      await assert.rejects(admin.query(`UPDATE social_coin_theses SET ${change}`), { code: "23514" }, change);
    }
    await apply(await migration("down"));
    await assert.rejects(admin.query("UPDATE social_coin_theses SET balance_atoms = NULL"), { code: "23502" });
    await apply(await migration("up"));
    const { rows } = await admin.query("SELECT text, state, balance_atoms, eligibility, wallets_digest, as_of_checkpoint, decimals FROM social_coin_theses");
    assert.deepEqual(rows, [{ text: "Thesis b11", state: "active", balance_atoms: null, eligibility: null, wallets_digest: null, as_of_checkpoint: null, decimals: null }]);
    for (const change of ["eligibility = 'holds'", "price_usd = 1", "decimals = 9", "wallets_digest = 'x'"]) {
      await assert.rejects(admin.query(`UPDATE social_coin_theses SET ${change}`), { code: "23514" }, change);
    }
    await assert.rejects(migration("down").then(apply), /cannot roll back while a thesis has no position/);
  }));

test("the list pages by keyset, one row per author, and leaves out closed accounts and removed theses", { skip }, () =>
  withFixture(async ({ admin, list, account, thesis }) => {
    // 22 authors one second apart, newest first; maya has two older theses besides her newest.
    const authors: string[] = [];
    for (let n = 0; n < 22; n += 1) {
      const id = uuid(0xc00 + n);
      await account(id, `crew_${String(n).padStart(2, "0")}`, hex(`cc${n.toString(16).padStart(2, "0")}`));
      await thesis(uuid(0xd00 + n), id, NOW - n * 1_000);
      authors.push(id);
    }
    await thesis(uuid(0xe01), A.maya, NOW - 100_000);
    await thesis(uuid(0xe02), A.maya, NOW - 200_000);
    await thesis(uuid(0xe03), A.maya, NOW + 1_000);
    // The same millisecond as crew_18, the 20th row: the cursor's thesis id splits the tie across the pages exactly.
    await thesis(uuid(0xe04), A.nova, NOW - 18_000);
    const first = await list({});
    assert.equal(first.theses.length, 20);
    assert.ok(first.next_cursor);
    const second = await list({ before: first.next_cursor! });
    const seen = [...first.theses, ...second.theses].map((row) => row.thesis_id);
    assert.equal(new Set(seen).size, seen.length, "no thesis on both pages");
    assert.equal(seen.length, 24, "22 crew, maya and nova once each");
    assert.equal(second.next_cursor, null);
    assert.deepEqual([first.theses.at(-1)!.author.callsign, second.theses[0]!.author.callsign], ["crew_18", "nova"]);
    assert.deepEqual(first.theses[0]!.author.callsign, "maya");
    assert.equal(first.theses[0]!.earlier_count, 2);
    // A closed account never shows. (A live account always has a callsign: `social_accounts_profile_or_callsign`.)
    await admin.query("UPDATE social_accounts SET deleted_at = now(), privacy = 'private', portfolio_public = false, sharing_since = NULL, privy_did = NULL WHERE account_id = $1", [A.maya]);
    const after = await list({});
    assert.equal(after.theses.some((row) => row.author.callsign === "maya"), false);
    assert.equal(after.theses[0]!.author.callsign, "crew_00");
    // A removed thesis leaves the list; the author's previous one is newest again.
    await admin.query("UPDATE social_coin_theses SET state = 'removed', removed_at = now(), removed_by = 'operator' WHERE thesis_id = $1", [uuid(0xd00)]);
    assert.equal((await list({})).theses.some((row) => row.author.callsign === "crew_00"), false);
    assert.equal(authors.length, 22);
  }));

const BOUGHT_AT = NOW - 500_000;
/** The checkpoint blast-infra's profits are of. */
const PROFITS_OF = 85_000;

/** The coin's price now. */
const priceAt = async (admin: Pool, usd: string) => {
  await admin.query("DELETE FROM blast_infra_fixture.prices WHERE coin_type = $1", [COIN]);
  await seedChainRead(admin, { prices: [{ coin_type: COIN, usd_price: usd, as_of_ms: NOW - 1_000, source: "pool" }] });
};

test("a card keeps the price at the post, and says sold, moved or neither only from what the shared wallets show", { skip }, () =>
  withFixture(async ({ admin, post, feed, following, holdings, positions: positionsOf, hold, remove, profitsAsked }) => {
    await priceAt(admin, "0.5");
    const card = async (callsign: string) => {
      const response = await post(callsign, { coin_type: COIN, text: `From ${callsign}`, card: true });
      assert.equal(response.status, 201, await response.clone().text());
      return thesisPostedSchema.parse(await response.json()).thesis;
    };
    await setPortfolio(admin, A.leo, false);
    for (const wallet of Object.values(W)) await hold(wallet, "1000");
    const swap = (wallet: string, at: number, kind: "trade_buy" | "trade_sell" = "trade_buy") => ({ ...trade(wallet, COIN, at, kind), digest: `${kind}${at}${wallet.slice(-4)}`.replace("_", "").padEnd(44, "1"), tx_slot: Number(`0x${wallet.slice(-2)}`) });
    await seedChainRead(admin, { activity: [W.maya, W.nova, W.kai].map((wallet) => swap(wallet, BOUGHT_AT)) });
    const posted = [await card("maya"), await card("nova"), await card("kai"), await card("leo")];
    assert.deepEqual(posted.map((thesis) => [thesis.author.callsign, thesis.posted.price_usd, thesis.position]), [
      ["maya", "0.5", { state: "holds" }], ["nova", "0.5", { state: "holds" }], ["kai", "0.5", { state: "holds" }], ["leo", "0.5", null]]);

    // What each author has and made comes for one reader at a time, one read a coin; a private one's wallet is not even asked about.
    const holding = { balance_atoms: "1000", profit_usd: "5.00", profit_bps: 5_000 };
    const held = async (reader?: string) => {
      const found = await holdings(posted.map((thesis) => thesis.thesis_id), reader);
      return Object.fromEntries(posted.flatMap(({ author, thesis_id }) => found[thesis_id] ? [[author.callsign, found[thesis_id]]] : []));
    };
    assert.deepEqual(await held(), { maya: holding, nova: holding, kai: holding });
    assert.deepEqual(profitsAsked, [[W.maya, W.nova, W.kai].sort()]);
    // Since those profits were worked out Nova bought and sold as much again, and Kai sent it all away and got it back:
    // the balances are the same and what they cost is not. Nova's two trades have one time, as those of near checkpoints can. What Maya got before is in Maya's profit.
    const balanceMoved = (wallet: string, checkpoint: number, change: number) => admin.query("INSERT INTO blast_infra_fixture.wallet_coin_changes (owner, coin_type, checkpoint, tx_slot, change) VALUES ($1, $2, $3, 0, $4)", [wallet, COIN, checkpoint, change]);
    await balanceMoved(W.maya, PROFITS_OF, 1_000);
    assert.deepEqual(await held(), { maya: holding, nova: holding, kai: holding });
    await seedChainRead(admin, { activity: [swap(W.nova, BOUGHT_AT + 1), { ...swap(W.nova, BOUGHT_AT + 1, "trade_sell"), checkpoint: PROFITS_OF + 1 }] });
    await balanceMoved(W.kai, PROFITS_OF + 1, -1_000);
    await balanceMoved(W.kai, PROFITS_OF + 2, 1_000);
    const unsaid = { balance_atoms: "1000", profit_usd: null, profit_bps: null };
    assert.deepEqual(await held(), { maya: holding, nova: unsaid, kai: unsaid });
    assert.ok(![...(await feed({ coin: COIN })).theses, ...posted].some((thesis) => "holding" in thesis), "no list has them");
    // Somebody an author has blocked, and an author who goes private, from the next answer on.
    await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [A.maya, A.kai]);
    assert.deepEqual(await positionsOf(posted.map((thesis) => thesis.thesis_id), "kai"), [null, { state: "holds" }, { state: "holds" }, null], "nor what they did");
    assert.deepEqual([Object.keys(await held("kai")), Object.keys(await held("nova")), Object.keys(await held())], [["nova", "kai"], ["maya", "nova", "kai"], ["maya", "nova", "kai"]]);
    await setPortfolio(admin, A.nova, false);
    assert.deepEqual(Object.keys(await held()), ["maya", "kai"]);
    await setPortfolio(admin, A.nova, true);
    await remove("kai", posted[2]!.thesis_id);
    assert.deepEqual(Object.keys(await held()), ["maya", "nova"], "a thesis that was taken down has none");
    await admin.query("UPDATE social_coin_theses SET state = 'active', removed_at = NULL, removed_by = NULL WHERE thesis_id = $1", [posted[2]!.thesis_id]);

    await priceAt(admin, "2");
    for (const wallet of Object.values(W)) await hold(wallet, "0");
    const asked = profitsAsked.length;
    const positions = async (reader?: string) => {
      const said = await positionsOf(posted.map((thesis) => thesis.thesis_id), reader);
      return Object.fromEntries(posted.map(({ author }, n) => [author.callsign, said[n]]));
    };
    const left = { state: "left" };
    assert.deepEqual(await positions(), { maya: left, nova: left, kai: left, leo: null }, "nothing says where the coins went");
    assert.equal((await positions("kai")).maya, null, "nor to somebody the author has blocked");
    assert.equal(profitsAsked.length, asked, "the words alone ask nobody's profit");

    const at = Date.now() + 60_000;
    // Maya sold it all at $3 a coin, Leo too; Nova sent it to somebody; Kai sold some and sent the rest.
    const sale = (wallet: string, atoms: string, usd: string) => ({ ...trade(wallet, COIN, at, "trade_sell"), checkpoint: 90_000, digest: `Sale${wallet.slice(-4)}`.padEnd(44, "1"), tx_slot: Number(`0x${wallet.slice(-2)}`), coin_amount: atoms, usd_value: usd });
    const decimals = posted[0]!.coin.decimals;
    const dollars = (atoms: number) => (3 * atoms / 10 ** decimals).toFixed(18);
    const cut = (through: number) => admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_coverage VALUES ($1, 0, $2) ON CONFLICT (coin_type) DO UPDATE SET through_checkpoint = excluded.through_checkpoint", [COIN, through]);
    await cut(89_999);
    await seedChainRead(admin, { activity: [sale(W.maya, "1000", dollars(1_000)), sale(W.leo, "1000", dollars(1_000)), sale(W.kai, "400", dollars(400))] });
    for (const [owner, atoms] of [[W.nova, 1_000], [W.kai, 600]] as const) {
      await admin.query("INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES ($1, $2, 90001, 1, $3, 'sent', $4, 0, $5, false)", [owner, COIN, at, hex("5e4d"), atoms]);
    }
    assert.deepEqual([(await positions()).maya, (await positions()).kai], [null, null], "a sale the receipts have not reached is not told");
    await cut(90_001);
    const [sold, moved, part] = [await positions()].flatMap((all) => [all.maya, all.nova, all.kai]);
    assert.deepEqual(sold, { state: "sold", sold_at_ms: at, sold_price_usd: "3" });
    // A crumb left behind is still a sale, and the word comes with the balance.
    await hold(W.maya, "1");
    assert.deepEqual([(await positionsOf([posted[0]!.thesis_id]))[0]?.state, (await holdings([posted[0]!.thesis_id]))[posted[0]!.thesis_id]?.balance_atoms], ["sold", "1"]);
    await hold(W.maya, "0");
    assert.deepEqual(moved, { state: "moved" });
    assert.deepEqual(part, { state: "sold_part", pct: 40, sold_at_ms: at, sold_price_usd: "3" });
    const page = await feed({});
    const private_ = page.theses.find((thesis) => thesis.author.callsign === "leo")!;
    assert.deepEqual([private_.posted.price_usd, private_.coin.price_usd], ["0.5", "2"], "a private position shows the coin's result and nothing of the wallets");
    await admin.query("INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1, 'account', $2, 'user')", [A.leo, A.nova]);
    const listed = [page, await feed({ feed: "top" }), await following("leo")].map(({ theses }) => theses.map((thesis) => thesis.position));
    assert.deepEqual(listed, [[null, null, null, null], [null, null, null, null], [null]], "no list says what became of a position");
    await admin.query("UPDATE social_account_wallets SET verified_at = now() WHERE address = $1", [W.kai]);
    await setPortfolio(admin, A.maya, false);
    assert.deepEqual([(await positions()).maya, (await positions()).kai], [null, null], "private from now on, and unlinked for a while");
  }));

test("Top is the others' likes plus how many times the price multiplied, ten at most, each author once; one like per account; following and the record", { skip }, () =>
  withFixture(async ({ admin, feed, following, like, thesis, remove, account }) => {
    await priceAt(admin, "3");
    const ids = { three: uuid(0xf1), liked: uuid(0xf2), both: uuid(0xf3), old: uuid(0xf4) };
    await thesis(ids.both, A.kai, NOW - 4_000);
    await thesis(ids.liked, A.nova, NOW - 3_000);
    await thesis(ids.three, A.maya, NOW - 2_000);
    await thesis(ids.old, A.maya, NOW - 31 * 86_400_000);
    await admin.query("UPDATE social_coin_theses SET posted_price_usd = CASE thesis_id WHEN $1::uuid THEN 3 ELSE 1 END", [ids.liked]);
    const fans = [];
    for (let n = 0; n < 4; n += 1) {
      await account(uuid(0xfa0 + n), `fan_${n}`, hex(`fa${n}`));
      fans.push(`fan_${n}`);
    }
    for (const fan of fans) assert.deepEqual([await like("PUT", fan, ids.liked), await like("PUT", fan, ids.both)], [204, 204]);
    assert.equal(await like("PUT", fans[0]!, ids.liked), 204, "liking twice");
    const scores = async () => (await feed({ feed: "top" })).theses.map((row) => [row.thesis_id, row.likes]);
    // 4 likes and 3x make 7, 4 likes and 1x make 5, 3x alone makes 3; past 30 days is out.
    assert.deepEqual(await scores(), [[ids.both, 4], [ids.liked, 4], [ids.three, 0]]);
    for (const fan of fans.slice(1)) assert.equal(await like("DELETE", fan, ids.liked), 204);
    assert.deepEqual(await scores(), [[ids.both, 4], [ids.three, 0], [ids.liked, 1]]);
    const pumped = uuid(0xf5);
    await thesis(pumped, A.maya, NOW - 5_000);
    await admin.query("UPDATE social_coin_theses SET posted_price_usd = 0.001 WHERE thesis_id = $1", [pumped]);
    for (const own of [ids.three, pumped]) assert.equal(await like("PUT", "maya", own), 204);
    for (const fan of fans) assert.equal(await like("PUT", fan, ids.liked), 204);
    await admin.query("UPDATE social_coin_theses SET posted_price_usd = 0.4 WHERE thesis_id = $1", [ids.both]);
    // 4 likes and 7.5x make 11.5; Maya's own like is no point, 3000x counts ten, and her other thesis stays out.
    assert.deepEqual(await scores(), [[ids.both, 4], [pumped, 1], [ids.liked, 4]]);
    await admin.query("DELETE FROM social_coin_theses WHERE thesis_id = $1", [pumped]);

    assert.deepEqual((await feed({ coin: COIN })).theses.map((row) => row.thesis_id), [ids.three, ids.liked, ids.both, ids.old], "newest first");
    await admin.query("UPDATE social_coin_theses SET created_at = created_at - interval '40 days'");
    assert.deepEqual([(await feed({ feed: "top" })).theses.length, (await feed({ feed: "top", coin: COIN })).theses.length], [0, 3], "a quiet coin's own Top is of any age");
    await admin.query("UPDATE social_coin_theses SET created_at = created_at + interval '40 days'");

    assert.deepEqual((await following("leo")).theses, []);
    await admin.query("INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1, 'account', $2, 'user')", [A.leo, A.nova]);
    assert.deepEqual((await following("leo")).theses.map((row) => row.thesis_id), [ids.liked]);
    assert.deepEqual((await following("leo", COIN)).theses.map((row) => row.thesis_id), [ids.liked]);
    assert.deepEqual((await following("leo", `${hex("0ff")}::other::OTHER`)).theses, [], "only the coin asked about");
    for (const [blocker, blocked] of [[A.nova, A.leo], [A.leo, A.nova]]) {
      await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [blocker, blocked]);
      assert.deepEqual([(await following("leo")).theses, (await following("leo", COIN)).theses], [[], []], "a follow outlives a block, and says nothing while it stands");
      await admin.query("DELETE FROM social_account_blocks");
    }
    assert.equal((await following("leo")).theses.length, 1);

    assert.equal(await remove("maya", ids.three), 204);
    assert.equal(await like("PUT", fans[0]!, ids.three), 404);
    const own = await feed({ author: "maya" });
    assert.deepEqual([own.theses.map((row) => row.thesis_id), own.record], [[ids.old], { theses: 2, up: 2, best: "3" }], "the words go, the result stays");
  }));
