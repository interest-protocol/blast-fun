import type { ClientWithCoreApi } from "@mysten/sui/client";
import { coinWithBalance, Transaction } from "@mysten/sui/transactions";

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

/** What the Sui kit read of the sender's USDC while it built: the coins of each page it needed, and the address balance. */
type HeldUsdc = { pages: bigint[]; addressBalance: bigint };

/** The client itself, which also notes the USDC it reads. A second read could see other coins than the bytes hold. */
function notingUsdc(client: ClientWithCoreApi, held: HeldUsdc): ClientWithCoreApi {
  const { core } = client;
  const noting: Partial<typeof core> = {
    listCoins: async (input) => {
      const page = await core.listCoins(input);
      if (input.coinType === USDC_COIN_TYPE) held.pages.push(page.objects.reduce((sum, coin) => sum + BigInt(coin.balance), 0n));
      return page;
    },
    getBalance: async (input) => {
      const answer = await core.getBalance(input);
      if (input.coinType === USDC_COIN_TYPE) held.addressBalance = BigInt(answer.balance.addressBalance);
      return answer;
    },
  };
  return over(client, { core: over(core, noting) });
}

/** `target` with some members replaced. The others still run on `target`, which may keep private fields. */
function over<Target extends object>(target: Target, members: Partial<Target>): Target {
  return new Proxy(target, {
    get(_, name) {
      if (Object.hasOwn(members, name)) return Reflect.get(members, name);
      const value: unknown = Reflect.get(target, name, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * The kit takes an amount from the address balance alone when that is enough. Otherwise it merges every coin of the
 * pages it needs, and what they leave over goes to the sender's address balance. Sui holds that change to the smallest
 * gasless transfer too, and would fail the transaction, so this refuses it before anyone signs.
 */
function refuseSmallChange(atoms: bigint, { pages, addressBalance }: HeldUsdc): void {
  const merged = pages.reduce((sum, page) => sum + page, 0n);
  const change = merged - atoms;
  if (addressBalance >= atoms || change <= 0n || change >= USDC_MIN_WITHDRAW_ATOMS) return;
  // Up to here the last page isn't needed, and nothing is left over.
  const withoutLastPage = merged - (pages.at(-1) ?? 0n) + addressBalance;
  const leavesEnough = merged - USDC_MIN_WITHDRAW_ATOMS;
  const less = leavesEnough > withoutLastPage ? leavesEnough : withoutLastPage;
  throw new SmallChangeError(merged, less >= USDC_MIN_WITHDRAW_ATOMS ? less : null);
}

/** What a transaction of `withdrawTransaction` takes, before the kit puts coins in its place. */
const askedAtoms = (transaction: Transaction) =>
  transaction.getData().commands.reduce((sum, command) => sum + BigInt((command.$Intent?.data.balance as bigint | undefined) ?? 0n), 0n);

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
  const atoms = askedAtoms(transaction);
  // A build puts coins in the amount's place, so a second one would check nothing.
  if (atoms === 0n) throw new Error("A gasless withdrawal is built once.");
  const held: HeldUsdc = { pages: [], addressBalance: 0n };
  const bytes = await transaction.build({ client: notingUsdc(client, held) });
  refuseSmallChange(atoms, held);
  return bytes;
}

/** The current Sui SDK reports a coin or address balance that is too small as an ordinary Error. */
export function isShortBalance(error: unknown): boolean {
  return error instanceof Error && /^Insufficient (?:balance of |address balance for )/.test(error.message);
}
