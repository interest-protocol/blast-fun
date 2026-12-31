import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createActivityStreamFixture, activityWallets, activityOrigin, accountId } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";
import { tradeTraderPath, traderProfilesPath, traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
test("trader profiles enforce event-time public naming on replica and uncached route", { skip: !databaseUrl }, async () => {
  const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
  try {
    const { now, admin } = fixture;
    const read = (traders: Parameters<typeof traderProfilesPath>[0]) => fixture.routes().TRADER_PROFILES(new Request(activityOrigin + traderProfilesPath(traders), { headers: { "x-forwarded-for": "203.0.113.91" } }), testClient("203.0.113.91"));
    const before = { address: activityWallets.late, timestampMs: now - 1001 };
    const after = { ...before, timestampMs: now - 1000 };
    const privateTrader = { address: activityWallets.private, timestampMs: now };
    const unlinked = { address: `0x${"f".repeat(64)}`, timestampMs: now };
    const response = await read([before, after, privateTrader, unlinked]);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), {
      [traderProfileKey(before)]: null,
      [traderProfileKey(after)]: { callsign: "late", avatarUrl: null, sharesPortfolio: true },
      [traderProfileKey(privateTrader)]: null,
      [traderProfileKey(unlinked)]: null,
    });
    // The route the live tape uses, under the same seeded state: the same naming rule at the same
    // event time, but asked for by the trade, so one URL serves every tab watching that fill and no
    // wallet address rides in a path. The seeded tie rows are keyed `150:<n/8>:<(n/2)%4>:<n%2>`
    // (`activity-stream-fixture.ts`): n=23 is maya's trade, n=21 late's, n=22 the private account's.
    const tradeId = (n: number) => `150:${Math.floor(n / 8)}:${Math.floor(n / 2) % 4}:${n % 2}`;
    const one = (activityId: string) =>
      fixture.routes().TRADE_TRADER(new Request(activityOrigin + tradeTraderPath(activityId), { headers: { "x-forwarded-for": "203.0.113.92" } }), testClient("203.0.113.92"));
    const maya = await one(tradeId(23));
    assert.equal(maya.status, 200);
    assert.equal(maya.headers.get("cache-control"), "public, s-maxage=10", "shared ten seconds, so one fill costs the origin one read");
    assert.deepEqual(await maya.json(), { callsign: "maya", avatarUrl: null }, "a shared answer says who, not whether they show their portfolio");
    // The rule at the trade's own time, which the trade decides and no caller can move: late shares
    // from a second before now, and this trade of theirs is two minutes old.
    assert.equal(await (await one(tradeId(21))).json(), null, "a trade from before its trader began sharing");
    assert.equal(await (await one(tradeId(22))).json(), null, "a private account is never named");
    // A trade the reader does not have is not an answer, so it must not be shared at the edge: the
    // hint can reach a tab before the replica has the row, and a cached `null` would go on hiding
    // that trader from every tab until it expired.
    const missing = await one("150:9:9:9");
    assert.equal(missing.status, 404, "a trade this tab has but the reader does not");
    assert.match(missing.headers.get("cache-control") ?? "", /no-store/, "and it is never cached, so the next ask recovers");

    // A row that exists but is not one the tape shows is the other kind of non-answer, and it is a
    // settled one: `null`, cached like any other. The activity view keeps rows for a hidden sale and
    // the id is guessable, so the actor's name is withheld -- but the row is there, and saying it is
    // not would be false and would invite the caller to keep asking for something that cannot change.
    for (const [activityId, what] of [
      ["104:0:0:0", "a trade on a hidden sale names nobody"],
      ["105:0:0:0", "nor one on an excluded coin"],
      ["103:0:0:0", "a launchpad buy is not a tape trade"],
    ] as const) {
      const settled = await one(activityId);
      assert.equal(settled.status, 200, what);
      assert.equal(await settled.json(), null, what);
      assert.equal(settled.headers.get("cache-control"), "public, s-maxage=10", `${what}, and it is shared`);
    }
    // A malformed id never reaches the database, and such an answer is never shared.
    for (const path of ["/api/social/home/trade/nope/trader", "/api/social/home/trade/150:2:2/trader", `${tradeTraderPath(tradeId(23))}?x=1`]) {
      const bad = await fixture.routes().TRADE_TRADER(new Request(activityOrigin + path, { headers: { "x-forwarded-for": "203.0.113.92" } }), testClient("203.0.113.92"));
      assert.equal(bad.status, 400, path);
      assert.match(bad.headers.get("cache-control") ?? "", /no-store/, path);
    }

    // Two people of whom one blocked the other are nobody to each other here, where names stand beside holdings and profit.
    const maya5 = { address: activityWallets.public, timestampMs: now - 5 * 60_000 }, sale = { ...maya5, position: tradeId(23) };
    const as = async (name: string | null, traders = [maya5, after], authorization = name && fixture.bearer(name)) => {
      const answer = await fixture.routes().TRADER_PROFILES(new Request(activityOrigin + traderProfilesPath(traders), { headers: { "x-forwarded-for": "203.0.113.93", ...(authorization && { authorization }) } }), testClient("203.0.113.93"));
      assert.equal(answer.headers.get("cache-control"), "private, no-store");
      return { status: answer.status, body: await answer.json() as Record<string, { callsign: string } | null> };
    };
    const names = async (name: string | null) => { const { body } = await as(name); return [maya5, after].map((trader) => body[traderProfileKey(trader)]?.callsign ?? null); };
    for (const [blocker, blocked] of [[4, 1], [1, 4]] as const) {
      await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [accountId(blocker), accountId(blocked)]);
      assert.deepEqual(await names("solo"), [null, "late"], `${blocker} blocked ${blocked}`);
      assert.deepEqual((await as("solo", [sale])).body, { profiles: { [traderProfileKey(sale)]: null }, sellReturns: {} }, "nor beside a sale's return");
      assert.deepEqual(await names("late"), ["maya", "late"], "a block is between those two");
      assert.deepEqual(await names(null), ["maya", "late"], "and a visitor has none");
      assert.equal((await as("solo", [maya5], "Bearer gone")).status, 401, "a session that does not check out is not a visitor's");
      await admin.query("DELETE FROM social_account_blocks");
    }
    assert.deepEqual(await names("solo"), ["maya", "late"]);
    await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [accountId(4), accountId(1)]);
    await admin.query("REVOKE SELECT ON social_account_blocks FROM blast_web");
    const unread = await as("solo");
    assert.ok(unread.status >= 500 && !JSON.stringify(unread.body).includes("maya"), "while blocks can't be read nobody is named");
    await admin.query("GRANT SELECT ON social_account_blocks TO blast_web");
    await admin.query("DELETE FROM social_account_blocks");

    await admin.query("UPDATE social_account_wallets SET verified_at = to_timestamp($1::numeric / 1000) WHERE address = $2", [now - 999.5, after.address]);
    assert.deepEqual(await (await read([after])).json(), { [traderProfileKey(after)]: null });
    const linked = { ...after, timestampMs: now - 999 };
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: { callsign: "late", avatarUrl: null, sharesPortfolio: true } });
    // Trading in the open is one choice and showing a portfolio another: the name stays, and says that it is for the trade alone.
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [accountId(3)]);
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: { callsign: "late", avatarUrl: null, sharesPortfolio: false } });
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accountId(3)]);
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: null });
    // A coin page asks about its dev as of a few minutes ago: an account that is not public now is unnamed at every time.
    const minutesAgo = { address: activityWallets.public, timestampMs: now - 5 * 60_000 };
    assert.equal((await (await read([minutesAgo])).json())[traderProfileKey(minutesAgo)]?.callsign, "maya");
    // Going private reaches the tape's read too; the edge holds the old answer for its ten seconds.
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accountId(1)]);
    assert.equal(await (await one(tradeId(23))).json(), null, "going private reaches the tape's read too");
    assert.deepEqual(await (await read([minutesAgo])).json(), { [traderProfileKey(minutesAgo)]: null }, "and the dev's, at once");
    for (const traders of [Array.from({ length: 21 }, (_, index) => ({ ...after, timestampMs: after.timestampMs - index })), [{ ...after, timestampMs: now + 1 }]]) {
      const invalid = await read(traders);
      assert.equal(invalid.status, 400);
      assert.match(invalid.headers.get("cache-control")!, /no-store/);
    }
  } finally { await fixture.close(); }
});
