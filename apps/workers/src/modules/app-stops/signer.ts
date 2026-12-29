// The key that runs the app's stops. It holds only SUI for network fees. A person's ticket names its address, and the
// contract lets that address do one thing: close the position when the ticket's price is reached. Even so, this signs
// nothing but that call, rebuilt here from the stop's own values.

import { TransactionDataBuilder, type Transaction } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { runStopTransaction, type StopRun } from "@blast/core/modules/perps/aftermath/run-stop.ts";

import { loadSignerKey } from "../worker-runtime/keys.ts";
import { assertAddressBalanceEnvelope, SignerRefusal, type SignedTransaction } from "../worker-runtime/signer.ts";

export const STOP_SIGNER_KEY = "APP_STOPS_SIGNER_KEY";

export type StopSigner = Readonly<{ address: string; sign(bytes: Uint8Array, run: StopRun, chainIdentifier: string): Promise<SignedTransaction> }>;

const program = (transaction: Transaction) => transaction.build({ onlyTransactionKind: true });

/** Throws unless `bytes` do nothing but run this stop, paid from the sender's own balance. */
export async function assertOnlyRunsStop(bytes: Uint8Array, run: StopRun, envelope: Readonly<{ sender: string; gasBudgetMist: bigint; chainIdentifier: string }>): Promise<void> {
  assertAddressBalanceEnvelope(bytes, envelope);
  if (normalizeSuiAddress(run.stop.executor) !== normalizeSuiAddress(envelope.sender)) throw new SignerRefusal("a stop of another address");
  const asked = await program(runStopTransaction(run));
  if (Buffer.compare(TransactionDataBuilder.fromBytes(bytes).build({ onlyTransactionKind: true }), asked) !== 0) throw new SignerRefusal("anything but the stop");
}

export function loadStopSigner(environment: Readonly<Record<string, string | undefined>>, gasBudgetMist: bigint): StopSigner {
  const key = loadSignerKey(environment, STOP_SIGNER_KEY);
  const address = key.toSuiAddress();
  return Object.freeze({
    address,
    async sign(bytes: Uint8Array, run: StopRun, chainIdentifier: string) {
      await assertOnlyRunsStop(bytes, run, { sender: address, gasBudgetMist, chainIdentifier });
      const { signature } = await key.signTransaction(bytes);
      return { digest: TransactionDataBuilder.getDigestFromBytes(bytes), signature };
    },
  });
}
