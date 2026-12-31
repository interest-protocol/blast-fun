import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

/**
 * How long a trade waits for the ones before it, in all. A sent trade is answered in about 25 s at worst, so after this
 * the one before is a wallet window left open.
 */
export const LONGEST_WAIT_MS = 45_000;
/** How long one step of a trade may take while the others wait: its build, a signature that asks nobody, or its sending. */
export const STEP_MS = 30_000;
/** How long a wallet may stay open for a signature. One that comes later goes nowhere, so the form is free again. */
export const SIGNING_MS = 120_000;
/** A wait shorter than this is not worth a word. */
const WAITS_MS = 100;
/** A price later than this is no longer the price of the press. */
const PRESS_MS = 2_000;

/** Why a trade that stood in line was not sent, in words for the trader. */
export class NotSent extends Error {}
export const PRICE_MOVED = "The price moved. Nothing was sent. Try again.";
const STILL_OPEN = "Another trade is still open in your wallet. Nothing was sent.";
const TOO_LATE = "It waited too long. Nothing was sent. Try again.";
const NO_ANSWER = "It took too long. Nothing was sent. Try again.";
const TOO_SLOW = "The price took too long. Nothing was sent. Try again.";

/** A trade that has to wait, and then that its turn has come. */
export type TurnNews = "waiting" | "going";

/** What `read` answers, or `late` when that takes longer than `within`: a connection that hangs ends nothing by itself. `Infinity` waits for as long as it takes. */
export async function inTime<Answer>(read: () => Promise<Answer>, within: number, late: () => Error): Promise<Answer> {
  const asked = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<never>((_, refuse) => {
    if (within !== Infinity) timer = setTimeout(() => refuse(late()), within);
  });
  try {
    const answer = await Promise.race([read(), slow]);
    // No timer runs while a phone sleeps.
    if (Date.now() - asked > within) throw late();
    return answer;
  } finally {
    clearTimeout(timer);
  }
}

/** One step before a trade is sent. While it takes, nothing is on its way, so one that never answers ends the press. */
export function inStep<Answer>(step: () => Promise<Answer>, within = STEP_MS): Promise<Answer> {
  return inTime(step, within, () => new NotSent(NO_ANSWER));
}

/** The price a trade is held to. One that takes longer than `within` is no longer the price of the press, and the trade is not sent. */
export function pressPrice<Price>(read: () => Promise<Price>, within = PRESS_MS): Promise<Price> {
  return inTime(read, within, () => new NotSent(TOO_SLOW));
}

/**
 * Runs `trade` once every earlier trade of this wallet on the same coins is over, in every tab. A trade is built on the
 * exact coin objects the wallet holds and uses them up, so one built before the last has landed is refused by Sui.
 * `trade` lasts until its transaction landed, failed or was given up. One that waited too long never runs (`NotSent`):
 * it was pressed at a price long gone.
 *
 * Trades that spend the same coins go in the order they were pressed. One that spends two coins waits for them one by
 * one, so a later trade that spends only the second can go first.
 *
 * `spends`: the coins it takes from the wallet, SUI too when the wallet pays the network fee. Trades that spend
 * different coins go side by side. Null, for a trade that cannot say yet, shares nothing with any other.
 *
 * `tell` hears about the wait, when there is one. From then on the trade is held to the price of its press. No timer
 * runs while a phone sleeps, so the clock decides: a trade that was not held in time is not sent either.
 *
 * `stop` ends a trade that still waits, with the reason it aborts with. One whose turn has come goes on.
 */
export async function inTurn<Result>(wallet: string, spends: readonly string[] | null, trade: () => Promise<Result>, tell?: (now: TurnNews) => void, stop?: AbortSignal): Promise<Result> {
  const line = `blast:trade:${normalizeSuiAddress(wallet)}`;
  // Always in the same order, so two trades never hold what the other waits for.
  const coins = [...new Set(spends?.map((coin) => normalizeStructTag(coin)))].sort();
  const pressedAt = Date.now();
  const limit = new AbortController();
  AbortSignal.timeout(LONGEST_WAIT_MS).addEventListener("abort", () => limit.abort(new NotSent(STILL_OPEN)), { once: true });
  const end = () => limit.abort(stop?.reason);
  stop?.addEventListener("abort", end);
  let waits = false;
  const waiting = setTimeout(() => {
    if (stop?.aborted) return end();
    if (Date.now() - pressedAt > PRESS_MS) return limit.abort(new NotSent(TOO_LATE));
    waits = true;
    tell?.("waiting");
  }, WAITS_MS);
  const go = () => {
    clearTimeout(waiting);
    if (Date.now() - pressedAt > (waits ? LONGEST_WAIT_MS : PRESS_MS)) throw new NotSent(TOO_LATE);
    if (waits) tell?.("going");
    return trade();
  };
  try {
    if (spends === null) return await next(line, "exclusive", limit.signal, go);
    return await next(line, "shared", limit.signal, coins.reduceRight((run, coin) => () => next(`${line}:${coin}`, "exclusive", limit.signal, run), go));
  } finally {
    clearTimeout(waiting);
    stop?.removeEventListener("abort", end);
  }
}

async function next<Result>(name: string, mode: LockMode, limit: AbortSignal, run: () => Promise<Result>): Promise<Result> {
  let begun = false;
  const begin = () => {
    begun = true;
    return run();
  };
  try {
    return await navigator.locks.request(name, { mode, signal: limit }, begin);
  } catch (error) {
    if (begun) throw error;
    if (limit.aborted) throw limit.reason;
    // This browser has no locks: the trade goes ahead, as it did before there was a line.
    return begin();
  }
}
