import assert from "node:assert/strict";
import test from "node:test";

import { closeAt, closeOrLiquidation, largestPart, liquidationPrice, partOf, sizeCostPpm, winLimit, type Position } from "./money.ts";

const SHARES = { winShareBps: 9_184n, blastFeeBps: 0n };
const position = (isLong: boolean, margin: bigint, size: bigint, entryWad: bigint, sizeCost = 0n, more: Partial<Position> = {}): Position => ({
  isLong, margin, size, winningSize: size, entryWad, deadbandPpm: 20n, sizeCostPpm: sizeCost, winCurvePpm: 273n, closeFeePpm: 40n, winFeeBps: 300n, longHoldBps: 0n, winLimit: null, ...more,
});

test("the liquidation price is the one Parchment stores", () => {
  const cases: readonly (readonly [boolean, bigint, bigint, bigint])[] = [
    [true, 49_097_675_925_250_000_000_000n, 100n, 48_643_154_190_371_998_125_000n],
    [true, 49_094_532_438_850_000_000_000n, 700n, 49_052_411_333_875_933_570_826n],
    [false, 49_094_532_438_850_000_000_000n, 1_000n, 49_123_969_520_500_334_460_000n],
    [false, 3_387_940_000_000_000n, 50n, 3_453_107_025_900_000n],
    [true, 2_608_344_590_000_000_000n, 500n, 2_605_080_246_745_615_000n],
  ];
  for (const [isLong, entryWad, leverage, expected] of cases) assert.equal(liquidationPrice({ isLong, entryWad, leverage, bufferWad: 750_000_000_000_000n }), expected);
});

test("a close pays what Parchment's own closes on Sui paid", () => {
  // Read from the events of closes on 27 December 2026: long or short, margin, size, entry, exit, size cost, loss or net win.
  const wins: readonly (readonly [boolean, bigint, bigint, bigint, bigint, bigint, bigint])[] = [
    [false, 4_995_000n, 3_666_330_000n, 799_726_520_000_000_000n, 797_931_160_000_000_000n, 0n, 6_326_198n],
    [false, 4_995_000n, 3_666_330_000n, 798_336_440_000_000_000n, 797_636_770_000_000_000n, 1n, 1_971_302n],
    [false, 1_155_000n, 866_250_000n, 806_435_098_030_000_000_000n, 803_928_460_370_000_000_000n, 2n, 2_153_481n],
    [false, 908_876n, 681_656_736n, 829_513_353_180_000_000_000n, 809_432_812_260_000_000_000n, 19n, 14_485_260n],
    [true, 995_000n, 746_250_000n, 804_625_931_250_000_000_000n, 804_815_291_350_000_000_000n, 0n, 33_275n],
    [true, 4_995_000n, 1_463_535_000n, 572_729_350_000_000_000n, 573_301_090_000_000_000n, 0n, 938_641n],
  ];
  for (const [isLong, margin, size, entry, exit, cost, net] of wins) assert.equal(closeAt(position(isLong, margin, size, entry, cost), exit, SHARES).returns, margin + net);

  const loser = position(true, 9_995_000n, 2_498_750_000n, 1_584_498_366_190_000_000_000n);
  assert.deepEqual(closeAt(loser, 1_583_654_309_810_000_000_000n, SHARES), { returns: 9_995_000n - 1_331_074n - 99_950n, venueFees: 99_950n, blastFee: 0n, liquidated: false, atWinLimit: false });
});

test("half a close pays Parchment's own preview, and the rest stays large enough", () => {
  const whole = position(false, 995_000n, 49_750_000n, 3_387_940_000_000_000n);
  assert.equal(closeAt(whole, 3_403_430_000_000_000n, SHARES).returns, 765_549n);
  assert.equal(closeAt(partOf(whole, 5_000n), 3_403_430_000_000_000n, SHARES).returns, 382_775n);

  const least = { margin: 900_000n, size: 45_000_000n };
  assert.equal(largestPart({ margin: 900_000n, size: 90_000_000n }, least), 0);
  for (const held of [whole, { margin: 1_333_333n, size: 66_666_650n }, { margin: 1_800_359n, size: 180_035_900n }, { margin: 99_995_000n, size: 9_999_500_000n }]) {
    const most = BigInt(largestPart(held, least));
    const stays = (share: bigint) => held.margin - held.margin * share / 10_000n >= least.margin && held.size - held.size * share / 10_000n >= least.size;
    assert.ok(stays(most) && !stays(most + 1n));
  }
});

test("a win stops at its limit, and every fee comes out of it", () => {
  const limits = { leverages: [400n, 1_000n], multiplesBps: [200_000n, 500_000n], poolShareBps: 1_000n };
  assert.equal(winLimit(limits, 24_454_321_622n, 995_000n, 50n), 19_900_000n);
  assert.equal(winLimit(limits, 24_454_321_622n, 1_000_000n, 700n), 35_000_000n);
  assert.equal(winLimit(limits, 24_454_321_622n, 1_000_000_000n, 1_000n), 2_445_432_162n);

  const held = position(true, 1_000_000n, 100_000_000n, 10n ** 18n, 0n, { winLimit: 20_000_000n, longHoldBps: 420n });
  assert.deepEqual(closeAt(held, 2n * 10n ** 18n, { ...SHARES, blastFeeBps: 100n }), {
    // 20.00 less 3% and 4.2%, less the close fee, less Blast's 1% of the 20.00.
    returns: 1_000_000n + 20_000_000n - 600_000n - 840_000n - 4_000n - 200_000n, venueFees: 1_444_000n, blastFee: 200_000n, liquidated: false, atWinLimit: true,
  });
});

test("a trade on the larger side costs more, and the liquidation price takes everything", () => {
  const ask = { sameSide: 0n, otherSide: 0n, size: 100_000_000n, freeSkew: 25_000_000n, skewScale: 1_000_000_000_000n, maxPpm: 500n };
  assert.equal(sizeCostPpm(ask), 28n);
  assert.equal(sizeCostPpm({ ...ask, otherSide: 75_000_000n }), 0n);
  assert.equal(sizeCostPpm({ ...ask, sameSide: 10n ** 12n }), 500n);

  const held = { ...position(false, 1_000_000n, 100_000_000n, 10n ** 18n), liquidationWad: 1_009_000_000_000_000_000n };
  assert.equal(closeOrLiquidation(held, held.liquidationWad, SHARES).returns, 0n);
  assert.ok(closeOrLiquidation(held, held.liquidationWad - 1n, SHARES).returns > 0n);
});
