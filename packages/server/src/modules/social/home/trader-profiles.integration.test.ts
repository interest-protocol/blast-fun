import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createActivityStreamFixture, activityWallets, activityOrigin, accountId } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";
import { traderProfilePath, traderProfilesPath, traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";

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
    await admin.query("UPDATE social_account_wallets SET verified_at = to_timestamp($1::numeric / 1000) WHERE address = $2", [now - 999.5, after.address]);
    assert.deepEqual(await (await read([after])).json(), { [traderProfileKey(after)]: null });
    const linked = { ...after, timestampMs: now - 999 };
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: { callsign: "late", avatarUrl: null } });
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accountId(3)]);
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: null });
    for (const traders of [Array(5).fill(after), [{ ...after, timestampMs: now + 1 }]]) {
      const invalid = await read(traders);
      assert.equal(invalid.status, 400);
      assert.match(invalid.headers.get("cache-control")!, /no-store/);
    }
  } finally { await fixture.close(); }
});

test("one trader's name is public, shared at the edge, and takes a chain time ahead of this clock", { skip: !databaseUrl }, async () => {
  const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
  try {
    const { now, admin } = fixture;
    const read = (trader: Parameters<typeof traderProfilePath>[0]) =>
      fixture.routes().TRADER_PROFILE(new Request(activityOrigin + traderProfilePath(trader), { headers: { "x-forwarded-for": "203.0.113.92" } }), testClient("203.0.113.92"));

    // The same naming rule, at the trade's own time: a moment before the account was sharing, nobody.
    const named = { address: activityWallets.late, timestampMs: now - 1000 };
    const answer = await read(named);
    assert.equal(answer.status, 200);
    // Shared for ten seconds, so one stranger's fill costs the origin one read however many tabs watch.
    assert.equal(answer.headers.get("cache-control"), "public, s-maxage=10");
    assert.deepEqual(await answer.json(), { callsign: "late", avatarUrl: null });
    assert.equal(await (await read({ ...named, timestampMs: now - 1001 })).json(), null, "a moment before they shared");
    assert.equal(await (await read({ address: activityWallets.private, timestampMs: now })).json(), null, "a private account is never named");

    // A hint carries the chain's time, which may lead this server's clock: read as now, not refused,
    // because a tab that cannot ask would show an address for ever.
    const ahead = await read({ ...named, timestampMs: now + 60_000 });
    assert.equal(ahead.status, 200);
    assert.deepEqual(await ahead.json(), { callsign: "late", avatarUrl: null });

    // Going private reaches the next read; the edge holds the old answer for at most its ten seconds.
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accountId(3)]);
    assert.equal(await (await read(named)).json(), null);

    // A malformed address or time never reaches the database, and is never cached.
    for (const path of [`/api/social/home/trader/0xnope/${now}`, `/api/social/home/trader/${activityWallets.late}/-1`, `/api/social/home/trader/${activityWallets.late}/${now}?x=1`]) {
      const bad = await fixture.routes().TRADER_PROFILE(new Request(activityOrigin + path, { headers: { "x-forwarded-for": "203.0.113.92" } }), testClient("203.0.113.92"));
      assert.equal(bad.status, 400, path);
      assert.match(bad.headers.get("cache-control") ?? "", /no-store/, path);
    }
  } finally { await fixture.close(); }
});
