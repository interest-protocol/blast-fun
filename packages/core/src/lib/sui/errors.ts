/**
 * Stable names for the Sui SDK's own errors, set where they enter our code,
 * the way `nameDriverError` names the pg driver's
 * ([errors](../../../../../docs/errors.md#backend-convention)).
 *
 * `@mysten/sui` 3.0.1 derives `SimulationError`, `ObjectError` and
 * `TransactionError` from `class SuiClientError extends Error {}`, which sets
 * no `name`, and its transaction resolver and `CoinWithBalance` intent throw
 * plain `Error`s with fixed messages for a wallet that cannot fund the
 * transaction. `errorLabel` reports `code`, then `name`, so without this every
 * one of them reaches a log, a metric or a route boundary as `"Error"`, which
 * no one can trace. Naming never changes what failed or hides it; a caller
 * that refuses on one of these reads the name set here rather than matching
 * the message again (`shortOfOwnCoin`).
 *
 * Ours, matched on the message, because the SDK publishes no code or class for
 * these. Delete it once `@mysten/sui` names them: check that
 * `new SimulationError("x").name !== "Error"`, and that the balance, gas and
 * input-object failures below each carry a `code` or a class of their own.
 */

const MAX_CAUSE_DEPTH = 4;

/** `name` is the SDK's unset default, so it is ours to set. */
const UNNAMED = "Error";

/**
 * The SDK's fixed wordings, each with the name we give it. Measured against
 * `@mysten/sui` 3.0.1 on 2026-12-05.
 */
const SUI_ERROR_NAMES: readonly (readonly [RegExp, string])[] = [
  // `src/transactions/intents/CoinWithBalance.ts`: the sender's own coins cannot
  // cover an amount the transaction spends, such as a launch's first buy.
  [/^Insufficient balance of /, "SuiInsufficientBalance"],
  [/^Insufficient address balance for existing withdrawals/, "SuiInsufficientBalance"],
  // `src/client/core-resolver.ts`: no coin is left to pay for gas.
  [/^No valid gas coins found for the transaction\./, "SuiNoGasCoins"],
  [/^Could not resolve gas payment/, "SuiNoGasCoins"],
  // `src/client/errors.ts`: a transaction lookup that found nothing.
  [/^Transaction [1-9A-HJ-NP-Za-km-z]{32,44} not found$/, "SuiTransactionNotFound"],
];

/**
 * An input object the node could not load: it has not got it, or not at the
 * version the transaction names. Said of what an earlier transaction has just
 * made, it means the node has not caught up.
 */
const OBJECT_UNAVAILABLE: readonly RegExp[] = [
  // `src/client/core-resolver.ts`.
  /^The following input objects are invalid: /,
  /^Failed to fetch object: /,
  // The fullnode's own words, which `src/grpc/core.ts` passes on. Measured on mainnet, 2026-12-25.
  /^Object 0x[0-9a-f]+ not found$/i,
  /^provided version doesn't match for object 0x/i,
  /Could not find the referenced object 0x/i,
  /because object 0x[0-9a-f]+ .* is unavailable for consumption/i,
];

const isObjectUnavailable = (error: Error): boolean => OBJECT_UNAVAILABLE.some((pattern) => pattern.test(error.message));

/**
 * `SimulationError` always assigns `executionError`, set or not, so the
 * property's presence identifies the class without an `instanceof` that two
 * bundles of the SDK would disagree on.
 */
const isSimulationError = (error: Error): boolean => "executionError" in error;

function suiErrorName(error: Error): string | null {
  if (isObjectUnavailable(error)) return "SuiInputObjectUnavailable";
  if (isSimulationError(error)) return "SuiSimulationError";
  return SUI_ERROR_NAMES.find(([pattern]) => pattern.test(error.message))?.[1] ?? null;
}

/**
 * Names `error`, and any error in its cause chain, in place and answers it
 * unchanged otherwise. An error that already carries a `code` or a name of its
 * own keeps it: only the SDK's unnamed default is replaced.
 */
export function nameSuiError<E>(error: E): E {
  try {
    let current: unknown = error;
    for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1, current = current.cause) {
      if (current.name !== UNNAMED) continue;
      const name = suiErrorName(current);
      if (name) current.name = name;
    }
  } catch {
    // Naming is diagnostic only: it must never replace the failure it labels.
  }
  return error;
}

/** `work`, with any Sui SDK failure it rejects with named first. */
export function withNamedSuiErrors<T>(work: Promise<T>): Promise<T> {
  return work.catch((error: unknown) => {
    throw nameSuiError(error);
  });
}

/** Whether `error`, or anything in its cause chain, is the node lacking an object a transaction takes. */
export function nodeLacksObject(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1, current = current.cause) {
    if (isObjectUnavailable(current)) return true;
  }
  return false;
}

/** The coin, wallet and held amount in the SDK's balance wording, when it names them. */
const SHORT_COIN = /^Insufficient balance of (?<coinType>[^ ]+) for owner (?<owner>0x[0-9a-fA-F]+)\.(?: Required: \d+, Available: (?<available>\d+))?/;

/**
 * The sender's own coins the SDK says cannot cover an amount the transaction
 * spends, or null when that is not what failed. `coinType` and `owner` are the
 * coin and wallet named in the refusal, and null when the SDK named neither,
 * so a caller that reports one wallet's shortfall checks them rather than
 * assuming whose and which coin it was. `available` is what the wallet does
 * hold, in that coin's smallest unit, for a caller that names which of several
 * amounts it fell short of; null when the wording carried no figures.
 *
 * Names `error` first, so a caller that rethrows or logs it after asking has
 * a traceable name on it rather than `"Error"`.
 */
export function shortOfOwnCoin(error: unknown): Readonly<{ coinType: string | null; owner: string | null; available: bigint | null }> | null {
  let current: unknown = nameSuiError(error);
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1, current = current.cause) {
    if (current.name !== "SuiInsufficientBalance") continue;
    const named = SHORT_COIN.exec(current.message)?.groups;
    return { coinType: named?.coinType ?? null, owner: named?.owner ?? null, available: named?.available === undefined ? null : BigInt(named.available) };
  }
  return null;
}
