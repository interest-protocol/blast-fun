import type { Transaction, TransactionArgument } from "@mysten/sui/transactions";
import { normalizeStructTag } from "@mysten/sui/utils";

import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";

/** The exchanges' word for "all of it". What a pool can't take then goes to the wallet. */
const ALL = (1n << 64n) - 1n;
/** One less also takes all of it, but what a pool can't take stays in the swap, whose confirmation then stops the trade. */
const ALL_OR_NOTHING = ALL - 1n;
/** Their calls take the pool's two coins as types and, as their only yes or no, whether the first one goes in. */
const EXCHANGES = /::(cetus|bluefin)::swap$/;
/** The beginning of a swap names no limit for what goes in. */
const CONTEXT = /::router::new_swap_context_v3$/;

/** The router for a trade that leaves only the coins it names in the wallet: `paid`, and the one it is for. */
export function wholeSwaps(router: TradeRouter, paid: string): TradeRouter {
  return { ...router, appendSwap: (tx, route, coin, slippageBps) => router.appendSwap(stoppingAtRests(tx, paid), route, coin, slippageBps) };
}

type Call = Parameters<Transaction["moveCall"]>[0];

/** The transaction as the exchanges' library writes to it, with every "all of it" of another coin than `paid` as {@link ALL_OR_NOTHING}. */
function stoppingAtRests(tx: Transaction, paid: string): Transaction {
  const all = new Set<unknown>();
  const directions = new Map<unknown, boolean>();
  // Behind stand-ins, because a transaction does not let its own fields answer differently.
  const pure = new Proxy((...given: Parameters<typeof tx.pure>) => tx.pure(...given), {
    get(_, name) {
      const target = tx.pure;
      if (name === "u64") {
        return (value: bigint | number | string) => {
          if (BigInt(value) !== ALL) return target.u64(value);
          // Written once the call says which coin it is of.
          const later = {};
          all.add(later);
          return later;
        };
      }
      if (name === "bool") {
        return (value: boolean) => {
          const argument = target.bool(value);
          directions.set(argument, value);
          return argument;
        };
      }
      return Reflect.get(target, name) as unknown;
    },
  });
  const moveCall = (call: Call) => {
    const given = (call.arguments ?? []) as readonly TransactionArgument[];
    if (!given.some((argument) => all.has(argument))) return tx.moveCall(call);
    const target = "target" in call ? call.target ?? "" : "";
    const write = (amount: bigint) => tx.moveCall({ ...call, arguments: given.map((argument) => (all.has(argument) ? tx.pure.u64(amount) : argument)) });
    if (CONTEXT.test(target)) return write(ALL);
    const direction = given.map((argument) => directions.get(argument)).find((value) => value !== undefined);
    const [first, second] = call.typeArguments ?? [];
    const coin = direction ? first : second;
    if (!EXCHANGES.test(target) || direction === undefined || !coin) throw new Error(`An exchange takes all of a coin in a way the app does not know: ${target}`);
    return write(normalizeStructTag(coin) === normalizeStructTag(paid) ? ALL : ALL_OR_NOTHING);
  };
  return new Proxy({}, {
    get(_, name) {
      if (name === "pure") return pure;
      if (name === "moveCall") return moveCall;
      const value = Reflect.get(tx, name, tx) as unknown;
      return typeof value === "function" ? (value as (...given: unknown[]) => unknown).bind(tx) : value;
    },
  }) as Transaction;
}
