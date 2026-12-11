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
    // The single-wallet route the live tape uses, under the same seeded state: the same naming rule at
    // the same event time, but one wallet per URL so every tab's ask is the same one and the answer is
    // shared at the edge.
    const one = (trader: Parameters<typeof traderProfilePath>[0]) =>
      fixture.routes().TRADER_PROFILE(new Request(activityOrigin + traderProfilePath(trader), { headers: { "x-forwarded-for": "203.0.113.92" } }), testClient("203.0.113.92"));
    const named = await one(after);
    assert.equal(named.status, 200);
    assert.equal(named.headers.get("cache-control"), "public, s-maxage=10", "shared ten seconds, so one fill costs the origin one read");
    assert.deepEqual(await named.json(), { callsign: "late", avatarUrl: null });
    assert.equal(await (await one(before)).json(), null, "a moment before they shared, nobody");
    assert.equal(await (await one(privateTrader)).json(), null, "a private account is never named");
    assert.equal(await (await one(unlinked)).json(), null, "nor a wallet no account owns");
    // A hint carries the chain's time, which can lead this server's clock. Read as now rather than
    // refused: a tab that cannot ask would show a short address for ever.
    const ahead = await one({ ...after, timestampMs: now + 60_000 });
    assert.equal(ahead.status, 200);
    assert.deepEqual(await ahead.json(), { callsign: "late", avatarUrl: null });
    // A malformed address or time never reaches the database, and such an answer is never shared.
    for (const path of [`/api/social/home/trader/0xnope/${now}`, `/api/social/home/trader/${activityWallets.late}/-1`, `/api/social/home/trader/${activityWallets.late}/${now}?x=1`]) {
      const bad = await fixture.routes().TRADER_PROFILE(new Request(activityOrigin + path, { headers: { "x-forwarded-for": "203.0.113.92" } }), testClient("203.0.113.92"));
      assert.equal(bad.status, 400, path);
      assert.match(bad.headers.get("cache-control") ?? "", /no-store/, path);
    }

    await admin.query("UPDATE social_account_wallets SET verified_at = to_timestamp($1::numeric / 1000) WHERE address = $2", [now - 999.5, after.address]);
    assert.deepEqual(await (await read([after])).json(), { [traderProfileKey(after)]: null });
    const linked = { ...after, timestampMs: now - 999 };
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: { callsign: "late", avatarUrl: null } });
    await admin.query("UPDATE social_accounts SET privacy = 'private', sharing_since = NULL WHERE account_id = $1", [accountId(3)]);
    assert.deepEqual(await (await read([linked])).json(), { [traderProfileKey(linked)]: null });
    assert.equal(await (await one(linked)).json(), null, "going private reaches the tape's read too");
    for (const traders of [Array(5).fill(after), [{ ...after, timestampMs: now + 1 }]]) {
      const invalid = await read(traders);
      assert.equal(invalid.status, 400);
      assert.match(invalid.headers.get("cache-control")!, /no-store/);
    }
  } finally { await fixture.close(); }
});
