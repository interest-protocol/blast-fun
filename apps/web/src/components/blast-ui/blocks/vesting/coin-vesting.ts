import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import { numberDecimal } from "#web/lib/market-format.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, duration, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { releaseDate } from "#web/lib/vesting/discovery.ts";
import { isSoon, lockedAt, nextRelease, type NextRelease } from "#web/lib/vesting/locked-curve.ts";
import { scheduleBounds, unlockDate } from "#web/lib/vesting/schedule-display.ts";
import { dollars, supplyText } from "../coin/people.ts";

/** The coin's live price and market cap in dollars, null while unknown. */
export type VestedCoin = Readonly<{ symbol: string; priceUsd: string | null; marketCapUsd: string | null }>;

/** Amounts of the coin in words: dollars at the live price, else coins; and as a share of the supply its market cap counts. */
export function wordsFor({ symbol, priceUsd, marketCapUsd }: VestedCoin) {
  const price = Number(priceUsd), cap = Number(marketCapUsd);
  return {
    say: (coins: number) => price > 0 ? dollars(numberDecimal(coins * price))! : `${shortQty(coins)} ${symbol}`,
    share: (coins: number) => price > 0 && cap > 0 ? supplyText({ shareBps: coins * price / cap * 1e4 }) : null,
  };
}
export type Words = ReturnType<typeof wordsFor>;

/** How long until a moment that is under a day away. */
const soon = (at: number, nowMs: number) => isSoon(at, nowMs) ? duration(BigInt(at - nowMs), false) : null;
const onDay = (at: number, nowMs: number) => releaseDate(BigInt(at), BigInt(nowMs));
/** When an amount comes free, after the amount. */
function whenFreed({ at, daily }: NextRelease, nowMs: number): string {
  if (at === null) return "a day";
  if (daily) return "a day from " + onDay(at, nowMs);
  return soon(at, nowMs) ?? "on " + onDay(at, nowMs);
}
/** The same as a figure's label. */
export function unlocksWhen({ at, daily }: NextRelease, nowMs: number): string {
  if (at === null) return "Unlocks each day";
  return daily ? "Unlocks daily from " + onDay(at, nowMs) : "Unlocks " + (soon(at, nowMs) ?? onDay(at, nowMs));
}

export type Shared = Readonly<{ nowMs: number; words: Words; wallet: string | null; /** Whether a schedule's amounts are the reader's own and hidden. */ hides: (row: DirectoryRow) => boolean }>;

export const NONE = "—";

/** The day a schedule's last coins come free. */
function endsOn(row: DirectoryRow): string {
  const end = scheduleBounds(row.terms)?.[1];
  return end === undefined ? NONE : unlockDate(end).day;
}

/** What can be claimed right now; null when nothing can. */
function claimableOf({ coin_decimals: decimals }: DirectoryRow, atoms: bigint, say: Words["say"]): string | null {
  if (!atoms) return null;
  return decimals === null ? compactVestingAmount(atoms, null) : say(Number(atoms) / 10 ** decimals);
}

/** The row's figures in words. Amounts of the reader's own stay hidden while they hide theirs. */
export function figuresOf(row: DirectoryRow, { nowMs, words: { say, share }, hides }: Omit<Shared, "wallet">) {
  const amounts = directoryAmounts(row, BigInt(nowMs)), one = [row], total = BigInt(row.total);
  const ends = endsOn(row), unlocked = amounts && total ? Number(amounts.vested * 100n / total) + "%" : NONE;
  if (!amounts) return { ends, unlocked, claimable: null, locked: NONE, share: NONE, next: null };
  const locked = lockedAt(one, nowMs), next = row.coin_decimals !== null && amounts.unvested > 0n ? nextRelease(one, nowMs) : null;
  const when = next && whenFreed(next, nowMs);
  if (hides(row)) return { ends, unlocked: HIDDEN_AMOUNT, claimable: HIDDEN_AMOUNT, locked: HIDDEN_AMOUNT, share: NONE, next: when ? { amount: HIDDEN_AMOUNT, when } : null };
  const claimable = claimableOf(row, amounts.releasable, say);
  if (row.coin_decimals === null) return { ends, unlocked, claimable, locked: compactVestingAmount(amounts.unvested, null), share: NONE, next: null };
  return { ends, unlocked, claimable, locked: say(locked), share: (locked > 0 && share(locked)) || NONE, next: next && when ? { amount: say(next.amount), when } : null };
}
