import { z } from "zod";

import { SOL_MINT } from "./programs.ts";

const lamports = z.array(z.int().nonnegative());
const tokens = z.array(z.object({
  accountIndex: z.int().nonnegative(), mint: z.string(), owner: z.string(),
  uiTokenAmount: z.object({ amount: z.string().regex(/^\d{1,20}$/).transform(BigInt) }),
}));

/** What a transaction did, or would do: the same fields in a dry run and in a finished one. */
export const effectsSchema = z.object({
  err: z.unknown(), fee: z.int().nonnegative(),
  preBalances: lamports, postBalances: lamports, preTokenBalances: tokens, postTokenBalances: tokens,
});
export type Effects = z.infer<typeof effectsSchema>;

const change = (effects: Effects, at: number) => {
  const [before, after] = [effects.preBalances[at], effects.postBalances[at]];
  if (before === undefined || after === undefined) throw new Error("A balance is missing.");
  return BigInt(after) - BigInt(before);
};

/** The network fee and the deposits that Blast paid, in lamports. Blast's wallet is always the first account. */
export const paidByBlast = (effects: Effects) => -change(effects, 0);

/**
 * Each coin's change for one owner. SOL is the plain SOL together with the coin inside wrapped SOL accounts. `accounts`
 * are the addresses in the message itself, in its order.
 */
export function changesOf(effects: Effects, accounts: readonly string[], owner: string): ReadonlyMap<string, bigint> {
  const at = accounts.indexOf(owner);
  const moved = new Map<string, bigint>([[SOL_MINT, at < 0 ? 0n : change(effects, at)]]);
  const add = (list: Effects["preTokenBalances"], sign: bigint) => {
    for (const item of list) {
      if (item.owner === owner) moved.set(item.mint, (moved.get(item.mint) ?? 0n) + sign * item.uiTokenAmount.amount);
    }
  };
  add(effects.postTokenBalances, 1n);
  add(effects.preTokenBalances, -1n);
  return moved;
}
