import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import { numberDecimal } from "#web/lib/market-format.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, duration, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { releaseDate } from "#web/lib/vesting/discovery.ts";
import { lockedAt, nextRelease } from "#web/lib/vesting/locked-curve.ts";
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

const DAY = 86_400_000;
/** "on 12 Jan", or how long until it once that is under a day. */
const soon = (at: number, nowMs: number) => at - nowMs < DAY ? duration(BigInt(at - nowMs), false) : null;
const onDate = (at: number, nowMs: number) => soon(at, nowMs) ?? "on " + releaseDate(BigInt(at), BigInt(nowMs));
/** The same after "Unlocks": how long until it, or the date alone. */
export const onDay = (at: number, nowMs: number) => soon(at, nowMs) ?? releaseDate(BigInt(at), BigInt(nowMs));

export type Shared = Readonly<{ nowMs: number; words: Words; wallet: string | null; /** Whether a schedule's amounts are the reader's own and hidden. */ hides: (row: DirectoryRow) => boolean }>;

export const NONE = "—";

/** The day a schedule's last coins come free. */
function endsOn(row: DirectoryRow): string {
  const end = scheduleBounds(row.terms)?.[1];
  return end === undefined ? NONE : unlockDate(end).day;
}

/** The row's figures in words. Amounts of the reader's own stay hidden while they hide theirs. */
export function figuresOf(row: DirectoryRow, { nowMs, words: { say, share }, hides }: Omit<Shared, "wallet">) {
  const amounts = directoryAmounts(row, BigInt(nowMs)), one = [row], total = BigInt(row.total);
  const always = { released: amounts && total ? Number(amounts.vested * 100n / total) + "%" : NONE, ends: endsOn(row) };
  if (!amounts) return { ...always, locked: NONE, share: NONE, next: null };
  const locked = lockedAt(one, nowMs), next = row.coin_decimals !== null && amounts.unvested > 0n ? nextRelease(one, nowMs) : null;
  const when = next && (next.at === null ? "a day" : onDate(next.at, nowMs));
  if (hides(row)) return { ...always, locked: HIDDEN_AMOUNT, share: NONE, next: when ? { amount: HIDDEN_AMOUNT, when } : null };
  if (row.coin_decimals === null) return { ...always, locked: compactVestingAmount(amounts.unvested, null), share: NONE, next: null };
  return { ...always, locked: say(locked), share: (locked > 0 && share(locked)) || NONE, next: next && when ? { amount: say(next.amount), when } : null };
}
