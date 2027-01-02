import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createActivityStreamFixture, activityWallets, activityOrigin, accountId, activityAssets } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";
import { tradeTraderPath, traderProfilesPath, traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
test("Home and Trades share only the exact, visible curve sell outcome", { skip: !databaseUrl }, async () => {
  const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
  try {
    const { admin, now } = fixture;
    const timestampMs = now - 120_000;
    const address = activityWallets.public;
    const request = (path: string) => new Request(activityOrigin + path, { headers: { "x-forwarded-for": "203.0.113.94" } });
    const client = testClient("203.0.113.94");
    const tape = async (position: string, trading = true) => {
      const result = await fixture.routes(trading).TRADE_TRADER(request(tradeTraderPath(position, true)), client);
      assert.equal(result.status, 200);
      return result.json();
    };
    const batch = async (traders: Parameters<typeof traderProfilesPath>[0], trading = true) => {
      const result = await fixture.routes(trading).TRADER_PROFILES(request(traderProfilesPath(traders)), client);
      assert.equal(result.status, 200);
      return result.json();
    };
    const first = { address, timestampMs, position: "170:0:1:0" };
    const second = { ...first, position: "170:0:2:0" };
    const profile = { callsign: "maya", avatarUrl: null, sharesPortfolio: true };
    // One trade's answer is kept by a shared cache: it never says whether they show their portfolio.
    const traded = { callsign: "maya", avatarUrl: null };
    const gain = { costAtoms: "3002399751580331041", proceedsAtoms: "9007199254740993123" };
    const loss = { costAtoms: "100", proceedsAtoms: "70" };
    await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [accountId(1)]);
    await admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint, tx_slot, event_slot, part, timestamp_ms, digest, kind, product, actor, tx_sender,
       coin_type, quote_type, quote_amount, coin_amount, venue, curve_sell_cost)
      SELECT 170, 0, n, 0, $1, 'sell', CASE WHEN n = 6 THEN 'trade_buy' ELSE 'trade_sell' END,
        'market', wallet, wallet, CASE WHEN n = 9 THEN 'hidden' ELSE $2 END, $3,
        CASE WHEN n = 1 THEN 9007199254740993123 ELSE 70 END, 5,
        CASE WHEN n = 7 THEN 'cetus' ELSE 'blast_curve' END,
        CASE WHEN n = 1 THEN 3002399751580331041 WHEN n IN (6,7,8,10) THEN NULL ELSE 100 END
      FROM unnest($4::text[]) WITH ORDINALITY AS w(wallet,n)`,
    [timestampMs, activityAssets.standalone, activityAssets.quote,
      [address, address, activityWallets.anonymous, activityWallets.private, activityWallets.late, address, address, address, address, activityWallets.anonymous]]);
    assert.deepEqual(await tape(first.position), { profile: traded, sellReturn: gain });
    assert.deepEqual(await tape(second.position), { profile: traded, sellReturn: loss });
    assert.deepEqual(await batch([first, second]), {
      profiles: { [traderProfileKey(first)]: profile },
      sellReturns: { [first.position]: gain, [second.position]: loss },
    });
    for (const n of [3, 4, 5]) assert.deepEqual(await tape(`170:0:${n}:0`), { profile: null, sellReturn: loss }, "every unnamed wallet answers alike");
    const batched = [];
    for (const [n, wallet] of [[3, activityWallets.anonymous], [4, activityWallets.private], [5, activityWallets.late]] as const) {
      const position = `170:0:${n}:0`;
      batched.push(JSON.stringify(await batch([{ address: wallet, timestampMs, position }])).replaceAll(wallet, "the wallet").replaceAll(position, "the sale"));
    }
    assert.ok(batched[0]!.includes(loss.proceedsAtoms));
    assert.deepEqual(batched.slice(1), [batched[0], batched[0]]);
    assert.deepEqual(await tape("170:0:9:0"), { profile: null }, "hidden coin");
    for (const n of [6, 7, 8]) assert.deepEqual(await tape(`170:0:${n}:0`), { profile: traded }, "buy, migrated swap or unknown");
    assert.deepEqual((await batch([{ ...first, timestampMs: now }, { ...second, address: activityWallets.anonymous }])).sellReturns, {});
    assert.deepEqual((await batch([first], false)).sellReturns, {});
    assert.deepEqual(await tape(first.position, false), { profile: null });
    // Fails if what one of two people made is told to the other, whichever of them blocked: nobody, and no figure.
    const asSolo = async (asked: Parameters<typeof traderProfilesPath>[0] = [first]) => (await fixture.routes().TRADER_PROFILES(new Request(activityOrigin + traderProfilesPath(asked), { headers: { "x-forwarded-for": "203.0.113.94", authorization: fixture.bearer("solo") } }), testClient("203.0.113.94"))).json();
    const seen = { profiles: { [traderProfileKey(first)]: profile }, sellReturns: { [first.position]: gain } };
    assert.deepEqual(await asSolo(), seen);
    for (const [blocker, blocked] of [[4, 1], [1, 4]] as const) {
      await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)", [accountId(blocker), accountId(blocked)]);
      assert.deepEqual(await asSolo(), { profiles: { [traderProfileKey(first)]: null }, sellReturns: {} });
      // Fails if the same sale, asked for a second time under another wallet, brings the figure back.
      const again = { ...first, address: activityWallets.anonymous };
      for (const twice of [[first, again], [again, first], [first, first]]) assert.deepEqual((await asSolo(twice)).sellReturns, {});
      // The answer is word for word that of a sale by nobody we know whose cost is not known.
      const unnamed = { address: activityWallets.anonymous, timestampMs, position: "170:0:10:0" };
      const plain = (answer: unknown, { address, position }: typeof unnamed) => JSON.stringify(answer).replaceAll(address, "the wallet").replaceAll(position, "the sale");
      assert.equal(plain(await asSolo(), first), plain(await asSolo([unnamed]), unnamed));
      await admin.query("DELETE FROM social_account_blocks");
    }
    assert.deepEqual(await asSolo(), seen);
    await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [accountId(1)]);
    assert.deepEqual(await tape(first.position), { profile: traded });
    assert.deepEqual((await batch([first])).sellReturns, {});
    // A second owner removes the address from the canonical owner view: it is unnamed, and answers as any unnamed wallet.
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did,address) VALUES ($1,$2)", ["did:privy:activity-private", address]);
    assert.deepEqual(await tape(first.position), { profile: null, sellReturn: gain }, "conflicting owners");
    assert.deepEqual((await batch([first])).sellReturns, { [first.position]: gain }, "conflicting owners");
    await admin.query("DELETE FROM presale_embedded_wallets WHERE address = $1", [address]);
    await admin.query("DROP VIEW chain_read_v1.curve_sell_returns");
    assert.deepEqual(await tape(first.position), { profile: traded }, "older indexer keeps the name");
  } finally { await fixture.close(); }
});
