import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";

import { USDC_COIN_TYPE, USDC_MIN_WITHDRAW_ATOMS } from "./coin-types.ts";

export type Withdrawal = Readonly<{ coinType: string; atoms: bigint; recipient: string }>;

/** Native USDC uses the gasless balance API; other coins use an ordinary transfer. */
export function withdrawTransaction(request: Withdrawal, sender: string): Transaction {
  const tx = new Transaction();
  tx.setSender(sender);
  if (request.coinType === USDC_COIN_TYPE) {
    tx.setGasPrice(0);
    tx.setGasBudget(0);
    tx.setGasPayment([]);
    tx.moveCall({
      target: "0x2::balance::send_funds",
      typeArguments: [USDC_COIN_TYPE],
      arguments: [tx.balance({ type: USDC_COIN_TYPE, balance: request.atoms }), tx.pure.address(request.recipient)],
    });
    return tx;
  }
  // A sponsored transaction never touches the gas coin: SUI comes from the sender's own coins.
  const coin = tx.add(coinWithBalance({ type: request.coinType, balance: request.atoms, useGasCoin: false }));
  tx.transferObjects([coin], tx.pure.address(request.recipient));
  return tx;
}

/** Amounts that Sui takes in place of the one asked for: the next one up, and the next one down when there is one. */
export class SmallChangeError extends Error {
  readonly more: bigint;
  readonly less: bigint | null;

  constructor(more: bigint, less: bigint | null) {
    super("A gasless withdrawal must leave no change or at least the smallest transfer.");
    this.name = "SmallChangeError";
    this.more = more;
    this.less = less;
  }
}

/** Whether Sui runs a gasless transfer that leaves the sender this much of the coins it used. */
const allowedChange = (change: bigint) => change === 0n || change >= USDC_MIN_WITHDRAW_ATOMS;

/**
 * What the coins used leave over goes to the sender's address balance, and Sui holds that to the smallest gasless
 * transfer too. It would fail the transaction, so this refuses it before anyone signs.
 */
async function refuseSmallChange(client: ClientWithCoreApi, bytes: Uint8Array): Promise<void> {
  const { sender, kind } = bcs.TransactionData.parse(bytes).V1!;
  const { inputs, commands } = kind.ProgrammableTransaction!;
  const used = inputs.flatMap(({ Object: object }) => object?.ImmOrOwnedObject?.objectId ?? []);
  // An address balance gives exactly what is asked, on its own or on top of every coin used.
  if (used.length === 0 || inputs.some((input) => input.FundsWithdrawal)) return;
  const amount = commands.find((command) => command.SplitCoins)?.SplitCoins?.amounts[0]?.Input;
  const pure = amount === undefined ? undefined : inputs[amount]?.Pure?.bytes;
  if (pure === undefined) return;
  const atoms = BigInt(bcs.u64().parse(fromBase64(pure)));

  const balances = new Map<string, bigint>();
  let cursor: string | null = null;
  do {
    const page = await client.core.listCoins({ owner: sender, coinType: USDC_COIN_TYPE, cursor });
    for (const coin of page.objects) balances.set(coin.objectId, BigInt(coin.balance));
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor !== null && used.some((id) => !balances.has(id)));
  // A coin that moved since the build: Sui refuses the bytes itself.
  if (used.some((id) => !balances.has(id))) return;

  /** What `asked` would leave of the coins, taken in the same order until they are enough. */
  const changeOf = (asked: bigint) => {
    let held = 0n;
    for (const id of used) {
      if (held >= asked) break;
      held += balances.get(id)!;
    }
    return held - asked;
  };
  const change = changeOf(atoms);
  if (allowedChange(change)) return;
  const less = atoms + change - USDC_MIN_WITHDRAW_ATOMS;
  throw new SmallChangeError(atoms + change, less >= USDC_MIN_WITHDRAW_ATOMS && allowedChange(changeOf(less)) ? less : null);
}

/** The full bytes of a gasless USDC withdrawal, valid this epoch and the next. */
export async function buildGaslessWithdrawal(client: ClientWithCoreApi, transaction: Transaction): Promise<Uint8Array> {
  const [{ systemState }, { chainIdentifier }] = await Promise.all([
    client.core.getCurrentSystemState(),
    client.core.getChainIdentifier(),
  ]);
  const epoch = BigInt(systemState.epoch);
  // Sui checks expiry during simulation when the transfer draws only from an address balance.
  transaction.setExpiration({
    ValidDuring: {
      minEpoch: String(epoch),
      maxEpoch: String(epoch + 1n),
      minTimestamp: null,
      maxTimestamp: null,
      chain: chainIdentifier,
      nonce: crypto.getRandomValues(new Uint32Array(1))[0]!,
    },
  });
  const bytes = await transaction.build({ client });
  await refuseSmallChange(client, bytes);
  return bytes;
}

/** The current Sui SDK reports a coin or address balance that is too small as an ordinary Error. */
export function isShortBalance(error: unknown): boolean {
  return error instanceof Error && /^Insufficient (?:balance of |address balance for )/.test(error.message);
}
