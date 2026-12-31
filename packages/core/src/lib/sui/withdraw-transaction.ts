import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { USDC_COIN_TYPE } from "./coin-types.ts";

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

/** The full bytes of a gasless USDC withdrawal, valid this epoch and the next. */
export async function buildGaslessWithdrawal(client: ClientWithCoreApi, transaction: Transaction): Promise<Uint8Array> {
  return (await gaslessWithdrawal(client, transaction)).bytes;
}

/** The same bytes, with the last epoch they are good for, which is the next one, and about when that is over, with one more to spare. Null when the node does not say. */
export async function gaslessWithdrawal(client: ClientWithCoreApi, transaction: Transaction): Promise<Readonly<{ bytes: Uint8Array; sendByMs: number | null; lastEpoch: string }>> {
  const [{ systemState }, { chainIdentifier }] = await Promise.all([
    client.core.getCurrentSystemState(),
    client.core.getChainIdentifier(),
  ]);
  const epoch = BigInt(systemState.epoch);
  const lastEpoch = String(epoch + 1n);
  // Sui checks expiry during simulation when the transfer draws only from an address balance.
  transaction.setExpiration({
    ValidDuring: {
      minEpoch: String(epoch),
      maxEpoch: lastEpoch,
      minTimestamp: null,
      maxTimestamp: null,
      chain: chainIdentifier,
      nonce: crypto.getRandomValues(new Uint32Array(1))[0]!,
    },
  });
  const sendByMs = Number(systemState.epochStartTimestampMs) + 3 * Number(systemState.parameters?.epochDurationMs);
  return { bytes: await transaction.build({ client }), sendByMs: Number.isSafeInteger(sendByMs) ? sendByMs : null, lastEpoch };
}

/** The current Sui SDK reports a coin or address balance that is too small as an ordinary Error. */
export function isShortBalance(error: unknown): boolean {
  return error instanceof Error && /^Insufficient (?:balance of |address balance for )/.test(error.message);
}
