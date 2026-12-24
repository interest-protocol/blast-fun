import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLaunchRewards } from "@blast/core/modules/launchpad-contract/rewards.ts";
import { COIN_FIXTURE } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { launchRewardsBody } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/rewards-fixtures.ts";
import { feeDestinations } from "../../blast-ui/blocks/coin/fee-destinations.ts";

const fees = parseLaunchRewards(COIN_FIXTURE.launchId, launchRewardsBody("migrated", 0));

test("fee totals count each fee once and keep SUI and the launch token separate", () => {
  const quote = feeDestinations(fees, "quote")!;
  const meme = feeDestinations(fees, "meme")!;
  assert.equal(quote.total, 500_000_000n);
  assert.equal(meme.total, 1_000_000_000n);
  assert.deepEqual(Object.fromEntries(quote.parts.map(row => [row.key, row.amount])), {
    creator: 225_000_000n, holders: 135_000_000n, burn: 45_000_000n, liquidity: 45_000_000n, blast: 50_000_000n,
  });
  assert.equal(fees.vault?.deployed.buyback.quoteSpent, 40_000_000n);
  assert.deepEqual(quote.parts.map(row => row.bps), [4500n, 2700n, 900n, 900n, 1000n]);
  const minted = { ...fees.protocol.meme, accrued: 100000000000000n };
  assert.deepEqual(feeDestinations({ ...fees, protocol: { ...fees.protocol, meme: minted } }, "meme"), meme);
  for (const asset of [quote, meme]) assert.equal(asset.parts.reduce((sum, p) => sum + p.width, 0), 10000);
});

test("pool splits use collected fees even when the protocol also received vault residuals", () => {
  const body = launchRewardsBody("migrated", 0);
  const vault = body.vault as { protocol_fees: { accrued: { quote: string }; held: { quote: string } } };
  vault.protocol_fees.accrued.quote = "50287419";
  vault.protocol_fees.held.quote = "287419";
  const withResidual = parseLaunchRewards(COIN_FIXTURE.launchId, body);
  assert.equal(withResidual.vault?.protocol.quote.accrued, 50_287_419n);
  assert.deepEqual(feeDestinations(withResidual, "quote"), feeDestinations(fees, "quote"));
  assert.deepEqual(feeDestinations(withResidual, "meme"), feeDestinations(fees, "meme"));
});

test("incomplete and empty allocations never show an invented percentage", () => {
  const incomplete = { ...fees, vault: { ...fees.vault!, collected: { quote: 1n, meme: 0n } } };
  assert.equal(feeDestinations(incomplete, "quote"), null);
  const none = { accrued: 0n, claimed: 0n, outstanding: 0n };
  const party = { quote: none, meme: none, sui: none };
  assert.deepEqual(feeDestinations({ ...fees, vault: null, creator: party, protocol: party }, "quote"), { total: 0n, parts: [] });
});

test("curve-only amounts keep atomic precision above the safe integer range", () => {
  const n = 12_345_678_901_234_567_890n;
  const party = { ...fees.creator, quote: { accrued: n, claimed: 0n, outstanding: n } };
  const total = feeDestinations({ ...fees, creator: party, protocol: party, vault: null }, "quote")!;
  assert.equal(total.total, n * 2n);
  assert.deepEqual(total.parts.map(p => p.bps), [5000n, 5000n]);
});
