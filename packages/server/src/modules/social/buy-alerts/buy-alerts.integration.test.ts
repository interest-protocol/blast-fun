import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import test from "node:test";

import { SOCIAL_FOLLOWING_WALLETS_PATH } from "@blast/core/modules/social/contracts/buy-alerts.ts";

import { accountId, activityOrigin, activityWallets, createActivityStreamFixture } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test("followed wallets: signed-in only, private, and only the wallets the naming rule names now, each with its person", { skip: !databaseUrl }, async () => {
  const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
  try {
    const { admin } = fixture;
    // Followed wallets: signed-in only, private, and only wallets the naming rule names now.
    const wallets = (token?: string) =>
      fixture.buyAlerts().wallets.GET(new Request(activityOrigin + SOCIAL_FOLLOWING_WALLETS_PATH, { headers: token ? { authorization: token } : {} }), testClient());
    assert.equal((await wallets()).status, 401);
    await admin.query(
      "INSERT INTO social_follows (follower_account_id,target_kind,target_id,source) VALUES ($1,'account',$2,'user')",
      [accountId(1), accountId(2)],
    );
    const followed = await wallets(fixture.bearer("maya"));
    assert.equal(followed.status, 200);
    assert.equal(followed.headers.get("cache-control"), "private, no-store");
    const listed = (await followed.json()) as { wallets: string[]; people: { wallet: string; actor: { type: string; callsign: string } }[] };
    assert.deepEqual(listed.wallets, [activityWallets.late], "the private account's wallet is never listed");
    // The person comes with the wallet, so a tab names their trade as it lands instead of reading a card.
    assert.equal(listed.people.length, 1);
    assert.equal(listed.people[0]?.wallet, activityWallets.late);
    assert.equal(listed.people[0]?.actor.type, "account");
    assert.ok(listed.people[0]?.actor.callsign, "and is named by the same rule the card used");
    assert.deepEqual(await (await wallets(fixture.bearer("solo"))).json(), { wallets: [], people: [] });
  } finally {
    await fixture.close();
  }
});
