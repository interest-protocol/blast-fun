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
      [traderProfileKey(after)]: { callsign: "late", avatarUrl: null },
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
    assert.deepEqual(await maya.json(), { callsign: "maya", avatarUrl: null });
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
    // A tracked-pool fill: Home lists those coins, so its tape shows their fills, and a public trader
    // on one must be named like any other. An earlier version checked the coin against the trade-feed
    // set, which leaves tracked pools out, so this answered `null` and the trader kept a short address.
    const pooled = await one(`${100 + 8}:0:0:0`);
    assert.equal(pooled.status, 200, "a tracked-pool fill is a fill the tape shows");
    assert.deepEqual(await pooled.json(), { callsign: "maya", avatarUrl: null }, "so its public trader is named");
    // A malformed id never reaches the database, and such an answer is never shared.
    for (const path of ["/api/social/home/trade/nope/trader", "/api/social/home/trade/150:2:2/trader", `${tradeTraderPath(tradeId(23))}?x=1`]) {
      const bad = await fixture.routes().TRADE_TRADER(new Request(activityOrigin + path, { headers: { "x-forwarded-for": "203.0.113.92" } }), testClient("203.0.113.92"));
      assert.equal(bad.status, 400, path);
      assert.match(bad.headers.get("cache-control") ?? "", /no-store/, path);
    }

    await admin.query("UPDATE social_account_wallets SET verified_at = to_timestamp($1::numeric / 1000) WHERE address = $2", [now - 999.5, after.address]);
    assert.deepEqual(await (await read([after])).json(), { [traderProfileKey(after)]: null });
    const linked = { ...after, timestampMs: now - 999 };
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: { callsign: "late", avatarUrl: null } });
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accountId(3)]);
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: null });
    // Going private reaches the tape's read too; the edge holds the old answer for its ten seconds.
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accountId(1)]);
    assert.equal(await (await one(tradeId(23))).json(), null, "going private reaches the tape's read too");
    for (const traders of [Array(5).fill(after), [{ ...after, timestampMs: now + 1 }]]) {
      const invalid = await read(traders);
      assert.equal(invalid.status, 400);
      assert.match(invalid.headers.get("cache-control")!, /no-store/);
    }
  } finally { await fixture.close(); }
});
