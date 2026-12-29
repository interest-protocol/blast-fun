type Argument = Readonly<{ $kind: string; Input?: number; Result?: number; NestedResult?: readonly number[] }>;
export type BuiltCommand = Readonly<{
  $kind: string;
  SplitCoins?: Readonly<{ coin: Argument }>;
  MergeCoins?: Readonly<{ destination: Argument; sources: readonly Argument[] }>;
}>;

const name = ({ $kind, Input, Result, NestedResult }: Argument) => [$kind, Input ?? Result ?? NestedResult?.join(".")].join(" ");

/**
 * Whether a transaction stopped at command `at` because a trade paid less than its minimum: a payout check splits the
 * minimum off a coin and puts it straight back, so the coin it splits held less.
 */
export function payoutCheckFailed(error: Readonly<{ message: string }>, at: number, commands: readonly BuiltCommand[] | undefined): boolean {
  if (!/insufficient\s*coin\s*balance/i.test(error.message)) return false;
  const [split, merge] = [commands?.[at]?.SplitCoins, commands?.[at + 1]?.MergeCoins];
  if (!split || merge?.sources.length !== 1) return false;
  return name(merge.sources[0]!) === `NestedResult ${at}.0` && name(merge.destination) === name(split.coin);
}
