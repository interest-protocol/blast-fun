import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { KNOWN_BUYS_COINS_MAX, KNOWN_BUYS_PATH, KNOWN_BUYS_PER_COIN, KNOWN_BUYS_SPAN_MS, knownBuysSchema } from "@blast/core/modules/social/contracts/known-buys.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { seedChainRead, type ChainActivityRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { advanceWatermark, urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { readSentCoin } from "../coin-messages/sent-coin.ts";
import { noteLeaderboard, resetProTraders } from "../home/pro-traders.ts";
import type { PadReader } from "../pads/read.ts";
import { createReadCache, type ReadCache } from "../read-cache.ts";
import { readFollowedWallets, readOwnWallets, type SharedKnownBuys } from "./read.ts";
import { createKnownBuysRoute } from "./route.ts";

/** Buys by followed people and known traders over the web migrations, as the web and replica roles. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 4, statementTimeoutMs: 10_000 };
const MINUTE = 60_000;
const ORBIT = `${hex("0b17")}::orbit::ORBIT`;
const ORBIT_ID = hex("0b1700");
const PAD_COIN = `${hex("0bad")}::moon::MOON`;
const PAD_LAUNCH = hex("0bad00");
const QUOTE = `${hex("5dc")}::usdc::USDC`;
const PEOPLE = ["viewer", "friend", "trader", "other"] as const;
type Person = (typeof PEOPLE)[number];
const idOf = (person: Person) => uuid(0xb00 + PEOPLE.indexOf(person));
const walletOf = (person: Person) => hex(`b0b${PEOPLE.indexOf(person)}`);

test("a coin's buys by followed people and known traders, with the cap then and now", { skip }, async () => {
  const now = Date.now();
  const linked = now - 20 * 24 * 60 * MINUTE;
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 2 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL, "known-buys-web");
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), POOL, "known-buys-replica");
  let checkpoint = 60_000;
  const trade = (person: Person, at: number, extra: Partial<ChainActivityRow> = {}): ChainActivityRow => {
    checkpoint += 1;
    return {
      checkpoint, tx_slot: 0, event_slot: 1, part: 0, timestamp_ms: at, digest: `Kb${checkpoint}`.padEnd(44, "5"), kind: "trade_buy", product: "market",
      actor: walletOf(person), tx_sender: walletOf(person), presale_id: ORBIT_ID, coin_type: ORBIT, quote_type: QUOTE, quote_amount: "20000000",
      coin_amount: "500000000000", quote_refund: null, usd_value: "20", usd_price_as_of_ms: null, venue: "cetus", participants_after: null, total_commitments_after: null, ...extra,
    };
  };
  try {
    const activity = [
      trade("friend", now - KNOWN_BUYS_SPAN_MS - MINUTE),
      trade("friend", linked - MINUTE),
      trade("friend", now - 9 * MINUTE),
      trade("trader", now - 8 * MINUTE, { usd_value: "1234.567" }),
      trade("friend", now - 7 * MINUTE, { kind: "trade_sell" }),
      trade("other", now - 6 * MINUTE),
      trade("friend", now - 5 * MINUTE, { quote_amount: "1", usd_value: "0.000001" }),
      trade("friend", now - 4 * MINUTE, { usd_value: null }),
    ];
    const committed = checkpoint;
    activity.push(trade("friend", now - MINUTE));
    await seedChainRead(admin, {
      presales: [{
        presale_id: ORBIT_ID, sale_token: ORBIT, quote_type: QUOTE, sale_symbol: "ORBIT", sale_name: "Orbit", sale_icon_url: "https://cdn.blast.fun/ORBIT.png", sale_decimals: 9, quote_symbol: "USDC",
        quote_decimals: 6, lifecycle: "migrated", start_ms: 0, end_ms: 0, raise_target: "100000000000", min_commitment: "10000000", wallet_cap: null,
        total_commitments: "100000000000", participants: 0, venue: "cetus", pool_id: hex("0b1701"), updated_checkpoint: 1,
      }],
      prices: [{ coin_type: QUOTE, usd_price: "1", as_of_ms: now, source: "pyth" }, { coin_type: ORBIT, usd_price: "0.05", as_of_ms: now - 10_000, source: "pool" }],
      activity,
    });
    await admin.query("UPDATE blast_infra_fixture.activity SET market_cap_usd = 41000.129 WHERE actor = $1", [walletOf("trader")]);
    await admin.query("INSERT INTO presale_coin_metadata (coin_type, total_supply) VALUES ($1, 1000000000000000)", [ORBIT]);
    await admin.query(advanceWatermark(committed, 0, "market"));
    await admin.query(advanceWatermark(committed, 0, "presale"));
    for (const person of PEOPLE) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at, privacy, sharing_since) VALUES ($1, $2, $3, now(), now(), 'public', to_timestamp($4 / 1000.0))`,
        [idOf(person), `did:privy:${person}`, person, linked],
      );
      await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [walletOf(person), idOf(person), linked]);
    }
    const follow = (person: Person) => admin.query(
      "INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1, 'account', $2, 'user')", [idOf("viewer"), idOf(person)]);
    await follow("friend");

    const followed = async (of?: "holdings") => [...(await readFollowedWallets(autocommitReader(web, "social", { label: "test" }), idOf("viewer"), of)).keys()];
    assert.deepEqual(await readOwnWallets(autocommitReader(web, "social", { label: "test" }), idOf("viewer"), 5), [walletOf("viewer")], "their own wallets, and nobody else's");
    // What someone holds is said under their name only once they share their portfolio.
    const share = (shown: boolean) => admin.query("UPDATE social_accounts SET portfolio_public = $2 WHERE account_id = $1", [idOf("friend"), shown]);
    const sharing = async () => [...(await readFollowedWallets(autocommitReader(web, "social", { label: "test" }), idOf("viewer"))).values()].map(({ shares }) => shares);
    await share(false);
    assert.deepEqual(await sharing(), [false], "somebody whose trades are listed may not share what they hold");
    assert.deepEqual([await followed(), await followed("holdings")], [[walletOf("friend")], []]);
    await share(true);
    assert.deepEqual([await followed("holdings"), await sharing()], [[walletOf("friend")], [true]]);
    // The one who was blocked still follows them, and is told nothing of theirs any more.
    for (const [blocker, blocked] of [["friend", "viewer"], ["viewer", "friend"]] as const) {
      await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [idOf(blocker), idOf(blocked)]);
      assert.deepEqual([await followed(), await followed("holdings")], [[], []], `${blocker} blocked ${blocked}`);
      await admin.query("DELETE FROM social_account_blocks");
    }

    let padsDown = false;
    const padTrade = (person: Person, at: number, place: number, extra = {}) => ({
      cursor: `${place}-1-2`, launch_id: PAD_LAUNCH, timestamp_ms: at, trader: walletOf(person), side: "buy" as const, coin_amount: "7000", amount_usd: "3.456789", market_cap_usd: "800.00", ...extra,
    });
    const pads: PadReader = {
      coin: async (coinType) => (coinType === PAD_COIN ? { pad: "popular", launch_id: PAD_LAUNCH, coin_type: PAD_COIN, market_cap_usd: "900" } : null),
      profits: async () => null,
      buys: async (launchIds, wallets) => {
        if (padsDown) throw new Error("down");
        return [
          padTrade("friend", now - MINUTE, 9), padTrade("trader", now - MINUTE, 11), padTrade("friend", now - 2 * MINUTE, 8, { side: "sell" }),
          padTrade("friend", now - 3 * MINUTE, 7, { amount_usd: "0.004" }), padTrade("friend", linked - MINUTE, 6),
        ].filter((trade) => launchIds.includes(trade.launch_id) && wallets.includes(trade.trader));
      },
    };
    const routeWith = (trading: boolean, cache?: ReadCache<SharedKnownBuys>) => createKnownBuysRoute({
      kit: createSocialRouteKit({
        tradingVisible: () => trading,
        expectedOrigin: ORIGIN,
        verifyAccessToken: async (token) => ({ appId: "test", expiration: 0, issuedAt: 0, issuer: "privy.io", sessionId: "s-1", userId: `did:privy:${token}` }),
        limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "known-buys-fixture-pepper-0123456789" }),
        accounts: new PostgresSocialAccounts(() => web),
        primary: () => web,
      }),
      database: () => autocommitReader(replica, "social", { label: "test" }),
      primary: () => autocommitReader(web, "social", { label: "test" }),
      pads,
      cache,
      now: () => now,
    });
    const get = (coins: readonly string[], as: string | null = "viewer", trading = true, cache?: ReadCache<SharedKnownBuys>) => routeWith(trading, cache)(new Request(
      `${ORIGIN}${KNOWN_BUYS_PATH}?${new URLSearchParams(coins.map((coin) => ["coin", coin]))}`,
      { headers: as ? { authorization: `Bearer ${as}` } : {} },
    ), testClient());
    const read = async (...args: Parameters<typeof get>) => {
      const response = await get(...args);
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      return knownBuysSchema.parse(await response.json());
    };
    const summary = (page: Awaited<ReturnType<typeof read>>) => page.coins[0]!.buys.map((buy) => [buy.actor.callsign, buy.relation, buy.usd, buy.market_cap_usd, now - buy.at_ms]);

    resetProTraders();
    const unready = await read([ORBIT, `${hex("dead")}::no::NO`]);
    assert.equal(unready.traders_ready, false);
    assert.deepEqual(unready.coins.map((coin) => [coin.coin_type, coin.market_cap_usd]), [[ORBIT, "50000.00"]]);
    // No sell, no dust, nothing before the wallet was linked, nothing past the market checkpoint.
    const friends = [["friend", "followed", null, null, 4 * MINUTE], ["friend", "followed", "20.00", null, 9 * MINUTE]];
    assert.deepEqual(summary(unready), friends);

    await noteLeaderboard([idOf("trader"), idOf("friend")], now);
    const traderBuy = ["1234.57", "41000.13", 8 * MINUTE];
    const both = await read([ORBIT]);
    assert.equal(both.traders_ready, true);
    assert.deepEqual(summary(both), [friends[0], ["trader", "trader", ...traderBuy], friends[1]]);
    // Another launchpad's coin has the same shape, after the listed one; its fault takes nothing else down.
    const mixed = await read([ORBIT, PAD_COIN, `${hex("dead")}::no::NO`]);
    assert.deepEqual(mixed.coins.map((coin) => [coin.coin_type, coin.market_cap_usd]), [[ORBIT, "50000.00"], [PAD_COIN, "900.00"]]);
    assert.deepEqual(summary({ ...mixed, coins: mixed.coins.slice(1) }), [["trader", "trader", "3.46", "800.00", MINUTE], ["friend", "followed", "3.46", "800.00", MINUTE]]);
    padsDown = true;
    const down = await read([ORBIT, PAD_COIN]);
    assert.deepEqual(down.coins.map((coin) => coin.buys.length), [3, 0]);
    padsDown = false;
    await follow("trader");
    assert.deepEqual(summary(await read([ORBIT]))[1], ["trader", "followed", ...traderBuy]);
    assert.deepEqual(summary(await read([ORBIT], "viewer", false)), []);
    // A trader who hides their portfolio is gone at once, though the held wallets are a minute old at most and the
    // buys held for every reader of these coins still have theirs.
    await admin.query("DELETE FROM social_follows WHERE target_id = $1", [idOf("trader")]);
    const held = createReadCache<SharedKnownBuys>(60_000, 1);
    const shown = summary(await read([ORBIT], "other", true, held));
    assert.deepEqual(shown[0]!.slice(0, 2), ["friend", "trader"]);
    assert.deepEqual(shown[1], ["trader", "trader", ...traderBuy]);
    // So is one the reader has a block with, whoever blocked whom, and only for that reader.
    for (const [blocker, blocked] of [["trader", "other"], ["other", "trader"]] as const) {
      await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [idOf(blocker), idOf(blocked)]);
      assert.deepEqual(summary(await read([ORBIT], "other", true, held)), [shown[0], shown[2]], `${blocker} blocked ${blocked}`);
      assert.deepEqual(summary(await read([ORBIT], "viewer", true, held))[1], ["trader", "trader", ...traderBuy]);
      await admin.query("DELETE FROM social_account_blocks");
    }
    assert.deepEqual(summary(await read([ORBIT], "other", true, held)), shown);
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [idOf("trader")]);
    assert.deepEqual(summary(await read([ORBIT], "other", true, held)), [shown[0], shown[2]]);
    assert.deepEqual(summary(await read([ORBIT])), friends);

    await seedChainRead(admin, { activity: Array.from({ length: KNOWN_BUYS_PER_COIN + 5 }, (_, n) => ({ ...trade("friend", now - 3 * MINUTE - n), checkpoint: 50_000 + n })) });
    const full = summary(await read([ORBIT]));
    assert.equal(full.length, KNOWN_BUYS_PER_COIN);
    assert.equal(full[0]![4], 3 * MINUTE);

    assert.equal((await get([ORBIT], null)).status, 401);
    assert.equal((await get([])).status, 400);
    assert.equal((await get(Array.from({ length: KNOWN_BUYS_COINS_MAX + 1 }, (_, n) => `${hex((0x100 + n).toString(16))}::a::A`))).status, 400);

    // What a sent coin is stamped with: the same cap, by coin type or presale id; null for a coin without a market.
    const db = autocommitReader(replica, "social", { label: "test" });
    const sent = (key: string, from = pads) => readSentCoin(db, from, key, { nowMs: now });
    const listed = { marketCapUsd: "50000.00", onPad: false };
    assert.deepEqual(await Promise.all([sent(ORBIT), sent(ORBIT_ID), sent(hex("dead"))]), [listed, listed, { marketCapUsd: null, onPad: false }]);
    assert.deepEqual(await Promise.all([sent(PAD_COIN), sent(`${hex("dead")}::no::NO`)]), [{ marketCapUsd: "900.00", onPad: true }, { marketCapUsd: null, onPad: false }]);
    assert.deepEqual(await sent(PAD_COIN, { ...pads, coin: async () => { throw new Error("down"); } }), { marketCapUsd: null, onPad: null });
  } finally {
    resetProTraders();
    await Promise.all([web.end(), replica.end(), admin.end()]);
    await database.drop();
  }
});
