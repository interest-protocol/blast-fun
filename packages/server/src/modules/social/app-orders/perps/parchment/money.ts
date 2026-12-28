/**
 * What a position at Parchment pays, step for step and with the rounding of its contracts, so the number on the screen is
 * the number that arrives. Atoms of USDC, prices with 18 decimals (`wad`), `ppm` and `bps` as the contracts keep them.
 */
const WAD = 10n ** 18n;
const PPM = 1_000_000n;
const BPS = 10_000n;

const lower = (a: bigint, b: bigint) => (a < b ? a : b);
const above0 = (value: bigint) => (value > 0n ? value : 0n);
const up = (value: bigint, by: bigint) => (value + by - 1n) / by;
const part = (value: bigint, bps: bigint) => value * bps / BPS;

/** The price at which the whole margin is gone. Set when the position opens, and it never moves. */
export function liquidationPrice({ isLong, entryWad, leverage, bufferWad }: Readonly<{ isLong: boolean; entryWad: bigint; leverage: bigint; bufferWad: bigint }>): bigint {
  const buffer = lower(bufferWad, 4_000n * WAD / (BPS * leverage));
  return isLong
    ? up(entryWad * (leverage - 1n), leverage) * (WAD + buffer) / WAD
    : up(entryWad * (leverage + 1n) / leverage * (WAD - buffer), WAD);
}

/** What a trade's size takes off its price move, when its side of the market is already the larger one. */
export function sizeCostPpm(ask: Readonly<{ sameSide: bigint; otherSide: bigint; size: bigint; freeSkew: bigint; skewScale: bigint; maxPpm: bigint }>): bigint {
  if (ask.maxPpm === 0n || ask.size === 0n || ask.skewScale === 0n) return 0n;
  const free = ask.otherSide + ask.freeSkew;
  const after = above0(ask.sameSide + ask.size - free);
  const before = above0(ask.sameSide - free);
  return lower((after * after - before * before) * PPM / (2n * ask.size * ask.skewScale), ask.maxPpm);
}

export type PayoutLimits = Readonly<{ leverages: readonly bigint[]; multiplesBps: readonly bigint[]; poolShareBps: bigint }>;

function winMultipleBps({ leverages, multiplesBps }: PayoutLimits, leverage: bigint): bigint {
  const next = leverages.findIndex((step) => step > leverage);
  if (next === 0) return multiplesBps[0]!;
  if (next === -1) return multiplesBps.at(-1)!;
  const [low, high] = [leverages[next - 1]!, leverages[next]!];
  return (multiplesBps[next - 1]! * (high - leverage) + multiplesBps[next]! * (leverage - low)) / (high - low);
}

/** The most a position can win before fees: a multiple of its margin, or a share of the pool's cash when that is less. */
export function winLimit(limits: PayoutLimits, poolCash: bigint, margin: bigint, leverage: bigint): bigint {
  return lower(part(margin, winMultipleBps(limits, leverage)), part(poolCash, limits.poolShareBps));
}

/** The largest margin whose win limit still fits in `left`, or null when every margin does. */
export function mostMarginFor(limits: PayoutLimits, poolCash: bigint, left: bigint, leverage: bigint): bigint | null {
  const [poolShare, multipleBps] = [part(poolCash, limits.poolShareBps), winMultipleBps(limits, leverage)];
  if (left <= 0n || poolShare === 0n || multipleBps === 0n) return 0n;
  // The limit is rounded down, so this is the last margin that stays under the next whole atom.
  return poolShare <= left ? null : ((left + 1n) * BPS - 1n) / multipleBps;
}

export type Position = Readonly<{
  isLong: boolean;
  margin: bigint;
  /** Margin times leverage. */
  size: bigint;
  /** The part of the size that a win counts on. */
  winningSize: bigint;
  entryWad: bigint;
  deadbandPpm: bigint;
  sizeCostPpm: bigint;
  winCurvePpm: bigint;
  closeFeePpm: bigint;
  winFeeBps: bigint;
  /** Added to the win fee after the first hour. */
  longHoldBps: bigint;
  /** Null when the position has no limit on its win. */
  winLimit: bigint | null;
}>;

/** What the contracts keep back from a win, out of 10000, and Blast's share of the win before those fees. */
export type Shares = Readonly<{ winShareBps: bigint; blastFeeBps: bigint }>;
export type Result = Readonly<{ returns: bigint; venueFees: bigint; blastFee: bigint; liquidated: boolean; atWinLimit: boolean }>;

function grossWin(position: Position, exitWad: bigint): bigint {
  const { entryWad } = position;
  const free = entryWad * (position.deadbandPpm + position.sizeCostPpm) / PPM;
  const move = (position.isLong ? exitWad - entryWad : entryWad - exitWad) - free;
  if (move <= 0n) return 0n;
  const win = position.winningSize * move / entryWad;
  return position.winCurvePpm === 0n ? win : win * (move * PPM) / (move * PPM + position.winCurvePpm * entryWad);
}

/** What comes back when the whole position closes at `exitWad`. */
export function closeAt(position: Position, exitWad: bigint, shares: Shares): Result {
  const { isLong, margin, size, entryWad } = position;
  const closeFee = size * position.closeFeePpm / PPM;
  const lost = above0(isLong ? entryWad - exitWad : exitWad - entryWad);
  const loss = lower(size * lost / entryWad, margin);

  const trimmed = loss > 0n ? 0n : part(grossWin(position, exitWad), shares.winShareBps);
  const atWinLimit = position.winLimit !== null && trimmed > 0n && trimmed >= position.winLimit;
  const win = atWinLimit ? position.winLimit! : trimmed;
  const winFee = part(win, position.winFeeBps);
  const longHoldFee = lower(part(win, position.longHoldBps), above0(win - winFee - closeFee));
  const profit = win - winFee - longHoldFee;

  const closeFromProfit = lower(closeFee, profit);
  const closeFromMargin = lower(closeFee - closeFromProfit, margin - loss);
  const left = profit - closeFromProfit;
  const blastFee = lower(part(win, shares.blastFeeBps), left);
  return {
    returns: margin - loss - closeFromMargin + left - blastFee,
    venueFees: winFee + longHoldFee + closeFromProfit + closeFromMargin,
    blastFee, atWinLimit, liquidated: false,
  };
}

/** `closeAt`, or nothing back once the price has reached the liquidation price. */
export function closeOrLiquidation(position: Position & Readonly<{ liquidationWad: bigint }>, priceWad: bigint, shares: Shares): Result {
  const { isLong, liquidationWad } = position;
  if (isLong ? priceWad > liquidationWad : priceWad < liquidationWad) return closeAt(position, priceWad, shares);
  return { returns: 0n, venueFees: 0n, blastFee: 0n, liquidated: true, atWinLimit: false };
}

/** The part of a position that closes. The rest keeps its entry and its liquidation price. */
export function partOf(position: Position, shareBps: bigint): Position {
  if (shareBps === BPS) return position;
  const margin = part(position.margin, shareBps);
  return {
    ...position, margin, size: part(position.size, shareBps), winningSize: part(position.winningSize, shareBps),
    winLimit: position.winLimit === null ? null : position.winLimit * margin / position.margin,
  };
}

/** The largest part that can close while what stays is still large enough. 0 means only everything. */
export function largestPart({ margin, size }: Pick<Position, "margin" | "size">, least: Readonly<{ margin: bigint; size: bigint }>): number {
  if (margin <= least.margin || size <= least.size) return 0;
  // The part that closes is rounded down, so this is the last share that leaves `stays`.
  const share = (whole: bigint, stays: bigint) => ((whole - stays + 1n) * BPS - 1n) / whole;
  const [byMargin, bySize] = [share(margin, least.margin), share(size, least.size)];
  return Number(byMargin < bySize ? byMargin : bySize);
}
