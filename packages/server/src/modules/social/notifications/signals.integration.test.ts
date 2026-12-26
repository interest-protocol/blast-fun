import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import type { SocialAccount } from "@blast/core/modules/social/contracts/me.ts";
import type { SocialNotificationUnreadNewest } from "@blast/core/modules/social/contracts/notifications.ts";
import { SIGNAL_LISTS, type SignalList, type SocialSignals } from "@blast/core/modules/social/contracts/signals.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { CHAIN_READ_ROWS, FIXTURE_PRESALE_ID, FIXTURE_SALE_COIN_TYPE, seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { planNodes, type PlanNode } from "../../../../test/fixtures/modules/social/top-coins.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { createSocialNotificationRoutes } from "./route.ts";
import { readSignals } from "./signals.ts";
import { decodeNotificationCursor, encodeNotificationCursor } from "./store.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000 };
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.now();
const QUOTE = `${hex("dc")}::usdc::USDC`;
const COIN = { launch: hex("1a0c4"), type: `${hex("c1")}::meridian::MRDN` };
const OTHER = { launch: hex("2b1d5"), type: `${hex("c2")}::sable::SABL` };
const KAI = uuid(1);
const MIRA = { id: uuid(2), wallet: hex("a2"), callsign: "mirachen" };
const BOB = { id: uuid(3), wallet: hex("a3"), callsign: "bob_b" };
const ORIGIN = "https://blast.fun";
/** The coins' launcher, who has no Blast account. */
const DEV = { id: null, wallet: hex("de") };
const validator = createSocialValidator();
const accountOf = (id: string): SocialAccount => ({
  account_id: id, kind: "new", callsign: "signals_test", display_name: null, avatar_url: null, x_handle: null, verified: false,
  onboarding: { shown: true, completed: true }, privacy: "public", sharing_since_ms: null,
});

type Trade = Readonly<{ who: Readonly<{ id: string | null; wallet: string }>; coin?: typeof COIN; side?: "buy" | "sell"; usd: string | null; coins?: number; ago: number; dev?: true; launcher?: true; /** The coin began as a presale: `coin.launch` is that sale. */ sale?: true; /** The chain has it and nobody was told. */ quiet?: true }>;
type Fixture = Readonly<{
  /** A followed account's trade: the chain's row and Kai's notification of it. Returns the notification's ID. */
  trade: (trade: Trade) => Promise<string>;
  /** Any other notification to Kai. */
  notify: (row: Readonly<{ kind: string; key: string; launch?: string; presale?: string; actor?: typeof MIRA; ago: number; data?: object }>) => Promise<string>;
  read: (options?: Readonly<{ cursor?: string | null; coins?: boolean; account?: string; list?: SignalList }>) => Promise<SocialSignals>;
  bell: (options?: Readonly<{ coins?: boolean }>) => Promise<SocialNotificationUnreadNewest>;
  /** Marks everything the page showed read; answers the count left. */
  readAll: (through: string) => Promise<number>;
  sql: (text: string, values?: readonly unknown[]) => Promise<unknown>;
}>;

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 2 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "signals-web-test");
  try {
    for (const [index, account] of [{ id: KAI, wallet: hex("a1"), callsign: "kaimoreno" }, MIRA, BOB].entries()) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, onboarding_shown_at, onboarded_at, privacy, sharing_since)
         VALUES ($1, $2, $3, $3, now(), now(), 'public', $4)`,
        [account.id, `did:privy:signals-${index}`, account.callsign, new Date(NOW - 80 * DAY)],
      );
      await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'external', $3)",
        [account.wallet, account.id, new Date(NOW - 80 * DAY)]);
    }
    for (const [coin, symbol] of [[COIN, "MRDN"], [OTHER, "SABL"]] as const) {
      await admin.query(
        `INSERT INTO coins (coin_type, decimals, launcher, creator, metadata, pool_key, created_checkpoint, created_at_ms)
         VALUES ($1, 9, $2, $2, $3::jsonb, $4, 900, $5)`,
        [coin.type, hex("de"), JSON.stringify({ name: symbol, symbol, icon_url: "" }), `blast_curve:${coin.launch}`, NOW - 30 * DAY]);
      await admin.query(
        `INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms, quote_reserve, params)
         VALUES ($1, 'blast_curve', $2, $3, 'live', 900, $4, 900000000, '{"graduation_target":"1000000000"}')`,
        [`blast_curve:${coin.launch}`, coin.type, QUOTE, NOW - 30 * DAY]);
    }
    await seedChainRead(admin, {
      presales: CHAIN_READ_ROWS.presales,
      coin_metadata: [{ coin_type: QUOTE, name: "USD Coin", symbol: "USDC", description: null, icon_url: null, decimals: 6 }],
    });
    let slot = 0;
    let signedIn = KAI;
    let coinsShown = true;
    const routes = createSocialNotificationRoutes({ now: () => NOW, kit: createSocialRouteKit({
      tradingVisible: () => coinsShown,
      expectedOrigin: ORIGIN,
      verifyAccessToken: async () => ({
        appId: "signals-test", expiration: 2_000_000_000, issuedAt: 1_000_000_000, issuer: "privy.io", sessionId: "session", userId: "did:privy:signals",
      }),
      limiter: new MemoryRateLimiter(),
      accounts: { resolve: async () => accountOf(signedIn), resolveWallet: async () => accountOf(signedIn) },
      primary: () => web,
      metricSampleRate: 0,
    }), database: () => autocommitReader(web, "social") });
    const headers = { authorization: "Bearer verified-test-session", origin: ORIGIN, "content-type": "application/json" };
    const answer = async <Body>(response: Response): Promise<Body> => {
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      return body as Body;
    };
    const insert = async (values: readonly unknown[]) => (await admin.query<{ id: string }>(
      `INSERT INTO social_notifications (account_id, kind, source_key, launch_id, presale_id, actor_account_id, entry_id, occurred_at_ms, data, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING notification_id::text AS id`, [KAI, ...values, new Date(NOW)])).rows[0]!.id;
    await run({
      trade: async ({ who, coin = COIN, side = "buy", usd, coins = 1, ago, dev, launcher, sale, quiet }) => {
        slot += 1;
        const activity = `2000:${slot}:0:0`;
        await seedChainRead(admin, { activity: [{
          checkpoint: 2_000, tx_slot: slot, event_slot: 0, part: 0, timestamp_ms: NOW - ago, digest: `Sig${slot}`.padEnd(44, "1"),
          kind: `trade_${side}`, product: "launchpad", actor: who.wallet, tx_sender: who.wallet, presale_id: null, coin_type: coin.type,
          quote_type: QUOTE, quote_amount: "1", coin_amount: String(coins * 1e9), quote_refund: null, usd_value: usd, usd_price_as_of_ms: null,
          venue: "blast_curve", participants_after: null, total_commitments_after: null,
        }] });
        if (quiet) return "";
        return insert(["follow", `follow:${activity}`, sale ? null : coin.launch, sale ? coin.launch : null, who.id, `a:${activity}`, NOW - ago,
          { side, wallet: who.wallet, ...(usd === null ? {} : { usd }), ...(dev && { dev }), ...(launcher && { launcher }) }]);
      },
      notify: ({ kind, key, launch = null, presale = null, actor, ago, data = {} }) =>
        insert([kind, key, launch, presale, actor?.id ?? null, null, NOW - ago, { ...data, ...(actor && { wallet: actor.wallet }) }]),
      read: async ({ cursor = null, coins = true, account = KAI, list } = {}) => {
        [signedIn, coinsShown] = [account, coins];
        const query = new URLSearchParams({ ...(cursor !== null && { cursor }), ...(list && { list }) });
        const page = await answer<SocialSignals>(await routes.signals.GET(new Request(`${ORIGIN}/api/social/me/signals?${query}`, { headers }), testClient()));
        assert.deepEqual(validator.validate("signals-response", page).errors, []);
        return page;
      },
      bell: async ({ coins = true } = {}) => {
        [signedIn, coinsShown] = [KAI, coins];
        return answer(await routes.unread.GET(new Request(`${ORIGIN}/api/social/me/notifications/unread?newest=1&signals=1`, { headers }), testClient()));
      },
      readAll: async (through) => {
        [signedIn, coinsShown] = [KAI, true];
        const request = new Request(`${ORIGIN}/api/social/me/notifications/read?signals=1`, { method: "POST", headers, body: JSON.stringify({ through }) });
        return (await answer<{ unread_count: number }>(await routes.readAll.POST(request, testClient()))).unread_count;
      },
      sql: (text, values = []) => admin.query(text, [...values]),
    });
  } finally {
    await Promise.all([web.end(), admin.end()]);
    await database.drop();
  }
}

const rowOf = (page: SocialSignals, side: "buy" | "sell", coin = COIN) => page.trades.find((row) => row.side === side && row.coin.coin_key === coin.launch);

test("many trades of a coin are one row with the right total, and each person carries only their own share", { skip }, () =>
  withFixture(async ({ trade, read }) => {
    await trade({ who: MIRA, usd: "0.10", coins: 1, ago: 3 * HOUR });
    await trade({ who: MIRA, usd: "9.20", coins: 5, ago: 2 * HOUR });
    await trade({ who: BOB, usd: "30.70", coins: 10, ago: HOUR });
    // The coin's launcher, whose row does not say so, and an unnamed wallet that was its dev then.
    await trade({ who: DEV, side: "sell", usd: "10", ago: HOUR });
    await trade({ who: { id: null, wallet: hex("df") }, side: "sell", usd: "90", ago: HOUR, dev: true });
    // Together under a dollar: not a signal. One trade without its dollars: shown, with no total and no price.
    await trade({ who: MIRA, coin: OTHER, usd: "0.40", ago: HOUR });
    await trade({ who: MIRA, coin: OTHER, usd: "0.59", ago: HOUR });
    await trade({ who: MIRA, coin: OTHER, side: "sell", usd: "0.02", ago: HOUR });
    await trade({ who: MIRA, coin: OTHER, side: "sell", usd: null, ago: HOUR });

    const page = await read();
    assert.equal(page.trades.length, 3);
    const buys = rowOf(page, "buy")!;
    assert.deepEqual([buys.trades, buys.usd, buys.price_usd, buys.first_ms, buys.last_ms], [3, "40", "2.5", NOW - 3 * HOUR, NOW - HOUR]);
    assert.deepEqual(buys.people.map((person) => [person.account?.callsign, person.trades, person.usd, person.price_usd, person.role]),
      [["bob_b", 1, "30.7", "3.07", null], ["mirachen", 2, "9.3", "1.55", null]]);
    assert.deepEqual(rowOf(page, "sell")!.people.map((person) => [person.account, person.usd, person.role]), [[null, "90", "dev"], [null, "10", "dev"]]);
    const unknown = rowOf(page, "sell", OTHER)!;
    assert.deepEqual([unknown.trades, unknown.usd, unknown.price_usd, rowOf(page, "buy", OTHER)], [2, null, null, undefined]);
  }));

test("the bell counts the page's new rows, rings once for a growing one, and forgets what the page showed", { skip }, () =>
  withFixture(async ({ trade, notify, read, bell, readAll, sql }) => {
    assert.deepEqual(await bell(), { unread_count: 0, newest_unread_id: null });
    await trade({ who: MIRA, coin: OTHER, usd: "0.60", ago: HOUR });
    const first = await trade({ who: MIRA, usd: "5", ago: 2 * HOUR });
    // The hundredth buy is still the same signal.
    await sql(`INSERT INTO social_notifications (account_id, kind, source_key, launch_id, actor_account_id, occurred_at_ms, data)
      SELECT account_id, kind, source_key || ':' || i, launch_id, actor_account_id, occurred_at_ms, data
      FROM social_notifications, generate_series(1, 600) i WHERE notification_id = $1`, [first]);
    assert.deepEqual(await bell(), { unread_count: 1, newest_unread_id: first });
    // The row under a dollar becomes one with its second buy, and rings then.
    const worthy = await trade({ who: MIRA, coin: OTHER, usd: "0.60", ago: HOUR });
    assert.deepEqual(await bell(), { unread_count: 2, newest_unread_id: worthy });
    const sale = await notify({ kind: "fill", key: "fill:x", presale: FIXTURE_PRESALE_ID, ago: HOUR, data: { m: "filled", v: 80 } });
    // While trading is hidden only the sale is left, on the page and on the bell.
    assert.deepEqual(await bell({ coins: false }), { unread_count: 1, newest_unread_id: sale });
    await notify({ kind: "fill", key: "fill:y", presale: FIXTURE_PRESALE_ID, ago: 90 * 60_000, data: { m: "filled", v: 50 } });
    assert.equal((await bell({ coins: false })).unread_count, 1);
    const hidden = await read({ coins: false });
    assert.deepEqual([hidden.trades.length, hidden.presales.length], [0, 1]);

    const page = await read();
    assert.deepEqual([page.trades.map((row) => row.new), page.presales.map((row) => row.new)], [[true, true], [true]]);
    assert.equal((await bell()).unread_count, 3);
    assert.equal(await readAll(page.read_through!), 0);
    assert.deepEqual(await bell(), { unread_count: 0, newest_unread_id: null });
    // A read row that grows by cents stays read; by a dollar it is new again.
    await trade({ who: MIRA, coin: OTHER, usd: "0.60", ago: 60_000 });
    assert.deepEqual([(await read()).trades[0]!.new, (await bell()).unread_count], [false, 0]);
    await trade({ who: MIRA, coin: OTHER, usd: "0.60", ago: 50_000 });
    const grown = (await read()).trades[0]!;
    assert.deepEqual([grown.new, grown.usd, (await bell()).unread_count], [true, "2.4", 1]);
  }));

test("a dev's sales add up with the quiet ones between, and each one told rings", { skip }, () =>
  withFixture(async ({ trade, read, bell }) => {
    const sale = { who: DEV, side: "sell" } as const;
    // Before the first one told, the second of them in the same checkpoint.
    await trade({ ...sale, usd: "50", ago: 6 * HOUR, quiet: true });
    await trade({ ...sale, usd: "50", ago: 5 * HOUR, quiet: true });
    const first = await trade({ ...sale, usd: "10", coins: 2, ago: 5 * HOUR, dev: true });
    await trade({ ...sale, usd: "15", coins: 2, ago: 4 * HOUR, quiet: true });
    // Neither the dev's other coin and buys nor anybody else's sale is theirs.
    await trade({ ...sale, coin: OTHER, usd: "99", ago: 4 * HOUR, quiet: true });
    await trade({ who: DEV, usd: "99", ago: 4 * HOUR, quiet: true });
    await trade({ who: BOB, side: "sell", usd: "30", ago: 4 * HOUR });
    assert.deepEqual(await bell(), { unread_count: 1, newest_unread_id: first });
    const dump = await trade({ ...sale, usd: "500", coins: 6, ago: 3 * HOUR, dev: true });
    await trade({ ...sale, usd: "7", ago: 2 * HOUR, quiet: true });
    assert.deepEqual(await bell(), { unread_count: 1, newest_unread_id: dump });
    const { trades: [row, ...others] } = await read();
    assert.deepEqual([others, row!.trades, row!.usd, row!.new, row!.last_ms], [[], 5, "562", true, NOW - 2 * HOUR]);
    assert.deepEqual(row!.people.map((person) => [person.account?.callsign, person.role, person.trades, person.usd, person.first_ms]),
      [[undefined, "dev", 4, "532", NOW - 5 * HOUR], ["bob_b", null, 1, "30", NOW - 4 * HOUR]]);
    assert.equal(Number(row!.people[0]!.price_usd).toFixed(6), (532 / 11).toFixed(6));
  }));

test("a dev's sale counts on one page only, and once when the dev links their wallet between two", { skip }, () =>
  withFixture(async ({ trade, notify, read, sql }) => {
    const sale = { who: DEV, side: "sell", dev: true } as const;
    await trade({ ...sale, usd: "10", ago: 8 * DAY });
    // Between the two pages: it belongs to the sale before it, wherever the page ends.
    await trade({ who: DEV, side: "sell", usd: "3", ago: 6 * DAY, quiet: true });
    await notify({ kind: "fill", key: "fill:z", presale: FIXTURE_PRESALE_ID, ago: 6 * DAY, data: { m: "filled", v: 50 } });
    await trade({ ...sale, usd: "15", ago: DAY });
    await trade({ who: DEV, side: "sell", usd: "6", ago: DAY - 60_000, quiet: true });
    await sql("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'external', $3)", [DEV.wallet, MIRA.id, new Date(NOW - DAY / 2)]);
    await trade({ ...sale, who: { id: MIRA.id, wallet: DEV.wallet }, usd: "30", ago: 2 * HOUR });
    await trade({ who: DEV, side: "sell", usd: "7", ago: HOUR, quiet: true });
    const newest = await read();
    assert.deepEqual([newest.trades[0]!.trades, newest.trades[0]!.usd], [4, "58"]);
    assert.deepEqual(newest.trades[0]!.people.map((person) => [person.account?.callsign, person.trades, person.usd]), [["mirachen", 2, "37"], [undefined, 2, "21"]]);
    const older = await read({ cursor: newest.next_cursor });
    assert.deepEqual([older.trades[0]!.trades, older.trades[0]!.usd, older.next_cursor], [2, "13", null]);
    // Once the account goes private its sale is on no page, so what the dev sold after it stays with the sale before, wherever a page ends.
    await sql("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [MIRA.id]);
    for (const cursor of [null, encodeNotificationCursor({ occurredAtMs: NOW - 3 * HOUR, id: "1" })]) assert.equal((await read({ cursor })).trades[0]!.usd, "28");
  }));

test("once the fee cap moves, its owner is the dev and the launcher is the launcher, and both their sales count", { skip }, () =>
  withFixture(async ({ trade, read, sql }) => {
    const owner = { id: null, wallet: hex("0e") };
    await sql("UPDATE coins SET metadata = metadata || jsonb_build_object('dev', $1::text) WHERE coin_type = $2", [owner.wallet, COIN.type]);
    await trade({ who: DEV, side: "sell", usd: "10", ago: 3 * HOUR, launcher: true });
    await trade({ who: owner, side: "sell", usd: "15", ago: 2 * HOUR, quiet: true });
    // Sold as the dev before the cap moved: they are the launcher now.
    await trade({ who: DEV, side: "sell", usd: "2", ago: 4 * HOUR, dev: true });
    const row = rowOf(await read(), "sell")!;
    assert.deepEqual([row.trades, row.usd, row.people.map((person) => [person.account, person.role, person.usd])],
      [3, "27", [[null, "dev", "15"], [null, "launcher", "12"]]]);
  }));

test("a row growing too old for the week takes nothing with it: the bell rings for the coin's next trade only once it is news again", { skip }, () =>
  withFixture(async ({ trade, bell, sql }) => {
    const first = await trade({ who: MIRA, usd: "5", ago: 7 * DAY - 30_000 });
    await trade({ who: MIRA, usd: "5", ago: DAY });
    assert.deepEqual(await bell(), { unread_count: 1, newest_unread_id: first });
    const pass = (ms: number) => sql("UPDATE social_notifications SET occurred_at_ms = occurred_at_ms - $1::bigint, created_at = created_at - $1::bigint * interval '1 ms'", [ms]);
    await pass(60_000);
    assert.deepEqual(await bell(), { unread_count: 1, newest_unread_id: first });
    // A coin with nothing in the week before is a new signal, whatever is unread from before that.
    await trade({ who: MIRA, coin: OTHER, usd: "5", ago: 8 * DAY });
    assert.deepEqual(await bell(), { unread_count: 1, newest_unread_id: first });
    const again = await trade({ who: MIRA, coin: OTHER, usd: "5", ago: 0 });
    assert.deepEqual(await bell(), { unread_count: 2, newest_unread_id: again });
    // The row that arrives last makes the signal, though its trade is the older of the two.
    await trade({ who: MIRA, coin: OTHER, side: "sell", usd: "0.60", ago: 2 * HOUR });
    assert.deepEqual(await bell(), { unread_count: 2, newest_unread_id: again });
    const late = await trade({ who: MIRA, coin: OTHER, side: "sell", usd: "0.60", ago: 3 * HOUR });
    assert.deepEqual(await bell(), { unread_count: 3, newest_unread_id: late });
    // A week on, that older one no longer counts, though it arrived after the other: the next trade makes the signal again.
    await pass(7 * DAY - 2.5 * HOUR);
    const next = await trade({ who: MIRA, coin: OTHER, side: "sell", usd: "0.60", ago: 0 });
    assert.deepEqual(await bell(), { unread_count: 2, newest_unread_id: next });
    // What arrives more than a week late changes nothing, a dev's sale included, and hides nothing after it.
    await trade({ who: DEV, coin: OTHER, side: "sell", usd: "10", ago: 8 * DAY, dev: true });
    await trade({ who: MIRA, usd: "5", side: "sell", ago: 8 * DAY });
    assert.deepEqual(await bell(), { unread_count: 2, newest_unread_id: next });
    const caught = await trade({ who: MIRA, usd: "5", side: "sell", ago: 2 * DAY });
    assert.deepEqual(await bell(), { unread_count: 3, newest_unread_id: caught });
  }));

test("a page looks once for what is older, not again for each of its rows", { skip }, () =>
  withFixture(async ({ sql }) => {
    await sql(`INSERT INTO social_notifications (account_id, kind, source_key, occurred_at_ms)
      SELECT $1, 'referral_paid', 'referral_paid:' || i, $2 FROM generate_series(1, 20) i`, [KAI, NOW - DAY]);
    const statements: { text: string; values: readonly unknown[] }[] = [];
    const answer = await readSignals({ read: (text, values = []) => {
      statements.push({ text, values });
      return sql(text, values) as Promise<never>;
    } }, KAI, null, NOW, true, "payout");
    assert.equal(answer.payouts.length, 20);
    const [page] = statements;
    const { rows } = await sql(`EXPLAIN (ANALYZE, FORMAT JSON) ${page!.text}`, page!.values) as { rows: { "QUERY PLAN": [{ Plan: PlanNode }] }[] };
    const looks = planNodes(rows[0]!["QUERY PLAN"][0].Plan).filter((node) => node["Relation Name"] === "social_notifications").map((node) => node["Actual Loops"]);
    assert.ok(looks.length >= 3, "the page's start, its rows and what is older each read the notifications");
    assert.equal(Math.max(...looks), 1);
  }));

test("an older page starts at the next event, however long ago, the last one says so, and none is left out", { skip }, () =>
  withFixture(async ({ trade, read, bell, sql }) => {
    assert.deepEqual(await read(), { from_ms: null, next_cursor: null, read_through: null, trades: [], bonding: [], presales: [], payouts: [], moves: [] });
    await sql(`INSERT INTO social_notifications (account_id, kind, source_key, occurred_at_ms)
      SELECT $1, 'referral_paid', 'referral_paid:' || i, $2 FROM generate_series(1, 60) i`, [KAI, NOW - 60 * DAY]);
    await trade({ who: MIRA, usd: "3", ago: 40 * DAY });
    await trade({ who: MIRA, usd: "4", ago: 39 * DAY });
    const seen = await trade({ who: MIRA, usd: "5", ago: 20 * DAY });
    // Bob stops sharing: his newer trade is no signal, and neither opens the page nor ends it.
    await trade({ who: BOB, usd: "9", ago: HOUR });
    await sql("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [BOB.id]);
    const now = await read();
    assert.deepEqual([now.trades.map((row) => [row.usd, row.new]), now.from_ms, now.read_through], [[["5", false]], NOW - 20 * DAY, seen]);
    // The bell is for this week: what is older waits on the page.
    assert.equal((await bell()).unread_count, 0);
    // A cursor names only a row the page showed.
    assert.deepEqual(decodeNotificationCursor(now.next_cursor!), { occurredAtMs: NOW - 20 * DAY, id: seen });
    const older = await read({ cursor: now.next_cursor });
    assert.deepEqual([older.trades.map((row) => row.usd), older.from_ms], [["7"], NOW - 40 * DAY]);
    const last = await read({ cursor: older.next_cursor });
    assert.deepEqual([last.payouts.length, last.next_cursor], [60, null]);
  }));

test("read on for one list, a page starts at its next row, and says whether another one is left", { skip }, () =>
  withFixture(async ({ trade, notify, read }) => {
    await trade({ who: MIRA, usd: "9", ago: HOUR });
    await notify({ kind: "fill", key: "near:x", launch: COIN.launch, ago: 2 * HOUR, data: { progress: 90 } });
    await trade({ who: MIRA, side: "sell", usd: "5", ago: 10 * DAY });
    // The first page has this coin's bonding already.
    await notify({ kind: "follow", key: "launch:x", launch: COIN.launch, actor: MIRA, ago: 12 * DAY, data: { action: "launch" } });
    // Under a dollar: no row, so nothing to read on for.
    await trade({ who: MIRA, side: "sell", usd: "0.40", ago: 20 * DAY });
    await notify({ kind: "referral_paid", key: "referral_paid:2026-10", ago: 30 * DAY, data: { month: "2026-10" } });
    await notify({ kind: "fill", key: "near:y", launch: OTHER.launch, ago: 35 * DAY, data: { progress: 80 } });
    await trade({ who: MIRA, side: "sell", usd: null, ago: 45 * DAY });
    await trade({ who: MIRA, usd: "3", ago: 55 * DAY });
    await notify({ kind: "fill", key: "fill:x", presale: FIXTURE_PRESALE_ID, ago: 65 * DAY, data: { m: "filled", v: 50 } });
    await notify({ kind: "follow", key: "vest:x", launch: COIN.launch, actor: MIRA, ago: 75 * DAY, data: { action: "vest" } });
    const { next_cursor: cursor } = await read();
    const sold = await read({ cursor, list: "sell" });
    assert.deepEqual([sold.trades.map((row) => [row.side, row.usd]), sold.next_cursor === null], [[["sell", "5"]], false]);
    const first = await read({ cursor: sold.next_cursor, list: "sell" });
    assert.deepEqual([first.trades.map((row) => [row.side, row.usd]), first.next_cursor], [[["sell", null]], null]);
    const bonding = await read({ cursor, list: "bonding" });
    assert.deepEqual([bonding.bonding.map(({ note }) => note.coin?.symbol), bonding.next_cursor], [["SABL"], null]);
    const paid = await read({ cursor, list: "payout" });
    assert.deepEqual([paid.payouts.length, paid.next_cursor], [1, null]);
    const bought = await read({ cursor, list: "buy" });
    assert.deepEqual([bought.trades.map((row) => [row.side, row.usd]), bought.next_cursor], [[["buy", "3"]], null]);
    const sale = await read({ cursor, list: "presale" });
    assert.deepEqual([sale.presales.map((row) => row.note.kind), sale.next_cursor], [["fill"], null]);
    const moved = await read({ cursor, list: "move" });
    assert.deepEqual([moved.moves.map((note) => note.title), moved.next_cursor], [["mirachen locked MRDN in vesting"], null]);
    for (const list of SIGNAL_LISTS) {
      const none = await read({ cursor: encodeNotificationCursor({ occurredAtMs: NOW - 76 * DAY, id: "1" }), list });
      assert.deepEqual([none.from_ms, none.next_cursor, none.trades], [null, null, []], `no older ${list}`);
    }
    await assert.rejects(read({ cursor, list: "sold" as SignalList }), /invalid_parameter/, "a list the page does not have");
  }));

test("bonding and presales show their state now, and everything else stands alone", { skip }, () =>
  withFixture(async ({ notify, read, sql }) => {
    await notify({ kind: "follow", key: "launch:x", launch: COIN.launch, actor: MIRA, ago: 3 * HOUR, data: { action: "launch", dev: true } });
    await notify({ kind: "fill", key: "near:x", launch: COIN.launch, ago: HOUR, data: { progress: 90 } });
    await notify({ kind: "follow", key: "follow:a", presale: FIXTURE_PRESALE_ID, actor: MIRA, ago: 3 * HOUR, data: { usd: "20" } });
    await notify({ kind: "follow", key: "follow:b", presale: FIXTURE_PRESALE_ID, actor: MIRA, ago: 2 * HOUR, data: { usd: "80" } });
    await notify({ kind: "claim", key: "claim:a", presale: FIXTURE_PRESALE_ID, ago: HOUR });
    const paid = (month: string, atoms: string, assets: object[] | null, digest: string) => sql(`INSERT INTO social_referral_payments
      (account_id, month, amount_atoms, digest, recipient, assets) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [KAI, `${month}-01`, atoms, digest.repeat(43), hex("a1"), assets && JSON.stringify(assets)]);
    await paid("2026-10", "500000000", null, "A");
    await paid("2026-11", "0", [{ coin_type: "0x2::usdc::USDC", symbol: "USDC", decimals: 6, amount_atoms: "1740000" }, { coin_type: "0x2::deep::DEEP", symbol: "DEEP", decimals: 6, amount_atoms: "9" }], "B");
    await paid("2026-08", "2000", null, "C");
    for (const [month, ago] of [["2026-11", 1], ["2026-10", 2], ["2026-09", 3], ["2026-08", 4]] as const) {
      await notify({ kind: "referral_paid", key: `referral_paid:${month}`, ago: ago * HOUR, data: { month } });
    }
    await notify({ kind: "follow", key: "vest:a", launch: COIN.launch, actor: MIRA, ago: HOUR, data: { action: "vest" } });
    const page = await read();
    assert.deepEqual(page.bonding.map((row) => [row.note.title, row.curve]), [["MRDN reached 90% of its bonding target",
      { lifecycle: "live", progress_bps: 9_000, quote_remaining: "100000000", quote_symbol: "USDC", quote_decimals: 6 }]]);
    assert.deepEqual(page.presales.map((row) => [row.note.kind, row.phase, row.people.map((person) => [person.account?.callsign, person.trades, person.usd])]),
      [["claim", "trading", [["mirachen", 2, "100"]]]]);
    assert.deepEqual(page.payouts.map((note) => note.sub), ["1.74 USDC and 1 more", "0.5 SUI", "", "<0.01 SUI"]);
    assert.deepEqual([page.payouts.map((note) => note.href), page.moves.map((note) => note.title)], [Array(4).fill("/invites"), ["mirachen locked MRDN in vesting"]]);
  }));

test("trades of a coin that began as a presale are a trade row of the coin, apart from what its sale took", { skip }, () =>
  withFixture(async ({ notify, trade, read, bell, sql }) => {
    await sql("UPDATE blast_infra_fixture.presales SET creator = $1 WHERE presale_id = $2", [DEV.wallet, FIXTURE_PRESALE_ID]);
    const coin = { launch: FIXTURE_PRESALE_ID, type: FIXTURE_SALE_COIN_TYPE };
    await notify({ kind: "follow", key: "follow:commit", presale: FIXTURE_PRESALE_ID, actor: MIRA, ago: 4 * HOUR, data: { usd: "20" } });
    await trade({ who: DEV, coin, sale: true, side: "sell", usd: "10", ago: 3 * HOUR, dev: true });
    await trade({ who: DEV, coin, side: "sell", usd: "5", ago: 2 * HOUR, quiet: true });
    await trade({ who: MIRA, coin, sale: true, usd: "7", ago: HOUR });
    await notify({ kind: "follow", key: "vest:sale", presale: FIXTURE_PRESALE_ID, actor: MIRA, ago: HOUR, data: { action: "vest" } });
    const page = await read();
    assert.deepEqual(page.trades.map((row) => [row.side, row.coin.coin_key, row.coin.symbol, row.usd, row.people.map((person) => [person.account?.callsign, person.role])]), [
      ["buy", FIXTURE_PRESALE_ID, "BLAST", "7", [["mirachen", null]]], ["sell", FIXTURE_PRESALE_ID, "BLAST", "15", [[undefined, "dev"]]]]);
    assert.deepEqual(page.presales.map((row) => row.people.map((person) => person.usd)), [["20"]]);
    assert.deepEqual(page.moves.map((note) => note.title), ["mirachen locked Blast in vesting"]);
    assert.equal((await bell()).unread_count, 4);
    // Unlinking the wallet takes the trade and the vesting away, as on any coin; the commit was checked when it was made.
    await sql("DELETE FROM social_account_wallets WHERE account_id = $1", [MIRA.id]);
    const after = await read();
    assert.deepEqual([after.trades.map((row) => row.side), after.moves, after.presales.length], [["sell"], [], 1]);
  }));

test("a person who unlinks the wallet leaves the row, and nobody reads another account's", { skip }, () =>
  withFixture(async ({ trade, read, bell, sql }) => {
    await trade({ who: MIRA, usd: "5", ago: HOUR });
    await trade({ who: BOB, usd: "7", ago: HOUR });
    assert.deepEqual((await read({ account: BOB.id })).trades, []);
    await sql("DELETE FROM social_account_wallets WHERE account_id = $1", [BOB.id]);
    const page = await read();
    assert.deepEqual(page.trades.map((row) => [row.usd, row.people.map((person) => person.account?.callsign)]), [["5", ["mirachen"]]]);
    await sql("DELETE FROM social_account_wallets WHERE account_id = $1", [MIRA.id]);
    assert.deepEqual([(await read()).trades, (await bell()).unread_count], [[], 0]);
  }));
