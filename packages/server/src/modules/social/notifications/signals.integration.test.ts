import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import type { SocialSignals } from "@blast/core/modules/social/contracts/signals.ts";
import { CHAIN_READ_ROWS, FIXTURE_PRESALE_ID, seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { readSignals, readUnreadSignals } from "./signals.ts";
import { decodeNotificationCursor, markNotificationsRead } from "./store.ts";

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
const validator = createSocialValidator();

type Trade = Readonly<{ who: typeof MIRA; coin?: typeof COIN; side?: "buy" | "sell"; usd: string | null; coins?: number; ago: number; dev?: true }>;
type Fixture = Readonly<{
  db: ReadableDatabase;
  /** A followed account's trade: the chain's row and Kai's notification of it. Returns the notification's ID. */
  trade: (trade: Trade) => Promise<string>;
  /** Any other notification to Kai. */
  notify: (row: Readonly<{ kind: string; key: string; launch?: string; presale?: string; actor?: typeof MIRA; ago: number; data?: object }>) => Promise<string>;
  read: (options?: Readonly<{ cursor?: string | null; coins?: boolean; account?: string }>) => Promise<SocialSignals>;
  readAll: (through: string) => Promise<void>;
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
    const db = autocommitReader(web, "social");
    const insert = async (values: readonly unknown[]) => (await admin.query<{ id: string }>(
      `INSERT INTO social_notifications (account_id, kind, source_key, launch_id, presale_id, actor_account_id, entry_id, occurred_at_ms, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING notification_id::text AS id`, [KAI, ...values])).rows[0]!.id;
    await run({
      db,
      trade: async ({ who, coin = COIN, side = "buy", usd, coins = 1, ago, dev }) => {
        slot += 1;
        const activity = `2000:${slot}:0:0`;
        await seedChainRead(admin, { activity: [{
          checkpoint: 2_000, tx_slot: slot, event_slot: 0, part: 0, timestamp_ms: NOW - ago, digest: `Sig${slot}`.padEnd(44, "1"),
          kind: `trade_${side}`, product: "launchpad", actor: who.wallet, tx_sender: who.wallet, presale_id: null, coin_type: coin.type,
          quote_type: QUOTE, quote_amount: "1", coin_amount: String(coins * 1e9), quote_refund: null, usd_value: usd, usd_price_as_of_ms: null,
          venue: "blast_curve", participants_after: null, total_commitments_after: null,
        }] });
        return insert(["follow", `follow:${activity}`, coin.launch, null, who.id, `a:${activity}`, NOW - ago,
          { side, wallet: who.wallet, ...(usd === null ? {} : { usd }), ...(dev && { dev }) }]);
      },
      notify: ({ kind, key, launch = null, presale = null, actor, ago, data = {} }) =>
        insert([kind, key, launch, presale, actor?.id ?? null, null, NOW - ago, { ...data, ...(actor && { wallet: actor.wallet }) }]),
      read: async ({ cursor = null, coins = true, account = KAI } = {}) => {
        const page = await readSignals(db, account, cursor === null ? null : decodeNotificationCursor(cursor), NOW, coins);
        assert.deepEqual(validator.validate("signals-response", page).errors, []);
        return page;
      },
      readAll: (through) => withTransaction(web, async (tx) => markNotificationsRead(tx.forModule("social"), KAI, through, true)),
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
    await trade({ who: BOB, side: "sell", usd: "4", coins: 2, ago: HOUR, dev: true });
    // Together under a dollar: not a signal. One trade without its dollars: shown, with no total.
    await trade({ who: MIRA, coin: OTHER, usd: "0.40", ago: HOUR });
    await trade({ who: MIRA, coin: OTHER, usd: "0.59", ago: HOUR });
    await trade({ who: MIRA, coin: OTHER, side: "sell", usd: "0.02", ago: HOUR });
    await trade({ who: MIRA, coin: OTHER, side: "sell", usd: null, ago: HOUR });

    const page = await read();
    assert.equal(page.trades.length, 3);
    const buys = rowOf(page, "buy")!;
    assert.deepEqual([buys.trades, buys.usd, buys.price_usd, buys.first_ms, buys.last_ms], [3, "40", "2.5", NOW - 3 * HOUR, NOW - HOUR]);
    assert.deepEqual(buys.people.map((person) => [person.account?.callsign, person.trades, person.usd, person.price_usd]),
      [["bob_b", 1, "30.7", "3.07"], ["mirachen", 2, "9.3", "1.55"]]);
    assert.deepEqual(rowOf(page, "sell")!.people.map((person) => [person.account?.callsign, person.dev]), [["bob_b", true]]);
    const unknown = rowOf(page, "sell", OTHER)!;
    assert.deepEqual([unknown.trades, unknown.usd, rowOf(page, "buy", OTHER)], [2, null, undefined]);
  }));

test("the bell counts rows, rings once for a growing row, and forgets what the page showed", { skip }, () =>
  withFixture(async ({ db, trade, notify, read, readAll }) => {
    assert.deepEqual(await readUnreadSignals(db, KAI, true), { unread_count: 0, newest_unread_id: null });
    const first = await trade({ who: MIRA, usd: "5", ago: 2 * HOUR });
    await trade({ who: MIRA, usd: "5", ago: HOUR });
    const small = await trade({ who: MIRA, coin: OTHER, usd: "0.30", ago: HOUR });
    // Sixty buys are still one signal; the row under a dollar is none.
    assert.deepEqual(await readUnreadSignals(db, KAI, true), { unread_count: 1, newest_unread_id: first });
    const sale = await notify({ kind: "fill", key: "fill:x", presale: FIXTURE_PRESALE_ID, ago: HOUR, data: { m: "filled", v: 80 } });
    assert.deepEqual(await readUnreadSignals(db, KAI, true), { unread_count: 2, newest_unread_id: sale });
    // While trading is hidden only the sale is left, on the page and on the bell.
    assert.deepEqual(await readUnreadSignals(db, KAI, false), { unread_count: 1, newest_unread_id: sale });
    const hidden = await read({ coins: false });
    assert.deepEqual([hidden.trades.length, hidden.presales.length], [0, 1]);

    const page = await read();
    assert.deepEqual([page.read_through, page.trades.map((row) => row.new), page.presales.map((row) => row.new)], [sale, [true], [true]]);
    assert.ok(BigInt(small) < BigInt(sale));
    await readAll(page.read_through!);
    assert.deepEqual(await readUnreadSignals(db, KAI, true), { unread_count: 0, newest_unread_id: null });
    // A read row that grows by cents stays read; by a dollar it is new again.
    await trade({ who: MIRA, usd: "0.60", ago: 60_000 });
    assert.deepEqual([(await read()).trades[0]!.new, (await readUnreadSignals(db, KAI, true)).unread_count], [false, 0]);
    await trade({ who: MIRA, usd: "0.60", ago: 50_000 });
    const grown = (await read()).trades[0]!;
    assert.deepEqual([grown.new, grown.usd, (await readUnreadSignals(db, KAI, true)).unread_count], [true, "11.2", 1]);
  }));

test("an older page starts at the next event, however long ago, and the last one says so", { skip }, () =>
  withFixture(async ({ trade, read }) => {
    assert.deepEqual(await read(), { from_ms: null, next_cursor: null, read_through: null, trades: [], bonding: [], presales: [], payouts: [], moves: [] });
    await trade({ who: MIRA, usd: "3", ago: 40 * DAY });
    await trade({ who: MIRA, usd: "4", ago: 39 * DAY });
    await trade({ who: MIRA, usd: "5", ago: HOUR });
    const now = await read();
    assert.deepEqual([now.trades.map((row) => row.usd), now.from_ms], [["5"], NOW - HOUR]);
    const older = await read({ cursor: now.next_cursor });
    assert.deepEqual([older.trades.map((row) => row.usd), older.from_ms, older.next_cursor], [["7"], NOW - 40 * DAY, null]);
  }));

test("bonding and presales show their state now, and everything else stands alone", { skip }, () =>
  withFixture(async ({ notify, read }) => {
    await notify({ kind: "follow", key: "launch:x", launch: COIN.launch, actor: MIRA, ago: 3 * HOUR, data: { action: "launch", dev: true } });
    await notify({ kind: "fill", key: "near:x", launch: COIN.launch, ago: HOUR, data: { progress: 90 } });
    await notify({ kind: "fill", key: "fill:a", presale: FIXTURE_PRESALE_ID, ago: 2 * HOUR, data: { m: "filled", v: 80 } });
    await notify({ kind: "claim", key: "claim:a", presale: FIXTURE_PRESALE_ID, ago: HOUR });
    await notify({ kind: "referral_paid", key: "referral_paid:a", ago: HOUR });
    await notify({ kind: "follow", key: "vest:a", launch: COIN.launch, actor: MIRA, ago: HOUR, data: { action: "vest" } });
    const page = await read();
    assert.deepEqual(page.bonding.map((row) => [row.note.title, row.curve]), [["MRDN reached 90% of its bonding target",
      { lifecycle: "live", progress_bps: 9_000, quote_remaining: "100000000", quote_symbol: "USDC", quote_decimals: 6 }]]);
    assert.deepEqual(page.presales.map((row) => [row.note.kind, row.phase]), [["claim", "trading"]]);
    assert.deepEqual([page.payouts.map((note) => note.href), page.moves.map((note) => note.title)], [["/invites"], ["mirachen locked MRDN in vesting"]]);
  }));

test("a person who stops sharing or unlinks the wallet leaves the row, and nobody reads another account's", { skip }, () =>
  withFixture(async ({ db, trade, read, sql }) => {
    await trade({ who: MIRA, usd: "5", ago: HOUR });
    await trade({ who: BOB, usd: "7", ago: HOUR });
    assert.deepEqual((await read({ account: BOB.id })).trades, []);
    await sql("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [BOB.id]);
    const page = await read();
    assert.deepEqual(page.trades.map((row) => [row.usd, row.people.map((person) => person.account?.callsign)]), [["5", ["mirachen"]]]);
    await sql("DELETE FROM social_account_wallets WHERE account_id = $1", [MIRA.id]);
    assert.deepEqual([(await read()).trades, (await readUnreadSignals(db, KAI, true)).unread_count], [[], 0]);
  }));
