import { readLaunchCreation } from "@interest-protocol/blast-sdk/launchpad";
import { TransactionError, type ClientWithCoreApi, type SuiClientTypes } from "@mysten/sui/client";
import { RpcError, type SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";

import type { LaunchStepPlan } from "./store.ts";

export type PublishedLaunch = Readonly<{ launchId: string; memeType: string }>;
export type ReadPublishedLaunch = (saved: LaunchStepPlan, signal: AbortSignal) => Promise<PublishedLaunch | null>;

/** The successful transaction the server prepared with the draft's verified ticket. */
export async function readPublishedLaunch(client: ClientWithCoreApi, saved: LaunchStepPlan, signal: AbortSignal): Promise<PublishedLaunch | null> {
  try {
    const result = await client.core.getTransaction({ digest: saved.digest, include: { effects: true, objectTypes: true }, signal });
    if (result.$kind !== "Transaction" || result.Transaction.digest !== saved.digest) return null;
    const { launch, memeType } = readLaunchCreation(result.Transaction, saved.plan.launchpad_original_package_id);
    return { launchId: launch.objectId, memeType };
  } catch (error) {
    if (error instanceof TransactionError && error.reason === "notFound") return null;
    throw error;
  }
}

type GasReference = Readonly<{ objectId: string; version: string | number; digest: string }>;

/** Only an effect proving consumption of the exact reference can invalidate a retained plan. */
function consumed(effects: SuiClientTypes.TransactionEffects, reference: GasReference): boolean {
  return effects.changedObjects.some((change) => change.objectId === reference.objectId
    && change.inputState === "Exists" && change.inputVersion === String(reference.version) && change.inputDigest === reference.digest);
}

function historyProof(entries: SuiClientTypes.ListTransactionsResponse<{ effects: true }>["transactions"], saved: LaunchStepPlan, references: readonly GasReference[]): "original" | "replaced" | null {
  for (const entry of entries) {
    const transaction = entry.$kind === "Transaction" ? entry.Transaction : entry.FailedTransaction;
    if (transaction.digest === saved.digest) return "original";
    if (transaction.effects && references.some((reference) => consumed(transaction.effects, reference))) return "replaced";
  }
  return null;
}

async function firstEpochCheckpoint(client: SuiGrpcClient, epoch: bigint, signal: AbortSignal): Promise<bigint | undefined> {
  try {
    const { response } = await client.ledgerService.getEpoch({
      epoch, readMask: { paths: ["epoch", "first_checkpoint"] },
    }, { abort: signal });
    return response.epoch?.epoch === epoch ? response.epoch.firstCheckpoint : undefined;
  } catch (error) {
    if (error instanceof RpcError && error.code === "NOT_FOUND") return undefined;
    throw error;
  }
}

async function gasReferencesStillCurrent(client: SuiGrpcClient, references: readonly GasReference[], signal: AbortSignal): Promise<boolean> {
  const { objects } = await client.core.getObjects({ objectIds: references.map((reference) => reference.objectId), signal });
  return references.every((reference) => objects.some((object) => !(object instanceof Error)
    && reference.objectId === object.objectId && String(reference.version) === object.version && reference.digest === object.digest));
}

async function walletGasReplaced(client: SuiGrpcClient, saved: LaunchStepPlan, gasOwner: string, references: readonly GasReference[], startCheckpoint: bigint, signal: AbortSignal): Promise<boolean> {
  let before: string | null = null;
  for (let page = 0; page < 10; page++) {
    const result: SuiClientTypes.ListTransactionsResponse<{ effects: true }> = await client.core.listTransactions({
      filter: { sender: gasOwner }, include: { effects: true }, limit: 50, order: "descending", before, startCheckpoint, signal,
    });
    const proof = historyProof(result.transactions, saved, references);
    if (proof !== null) return proof === "replaced";
    if (!result.hasNextPage || !result.endCursor || result.endCursor === before) return false;
    before = result.endCursor;
  }
  return false;
}

/**
 * Called after the saved digest was not found. The history can prove that
 * another transaction consumed an exact gas reference. Missing results
 * from an indexed history cannot prove non-execution.
 */
export async function walletPlanFailed(client: SuiGrpcClient, saved: LaunchStepPlan): Promise<boolean> {
  const { gasData, sender, expiration } = Transaction.from(saved.plan.steps[0].transaction).getData();
  const gasOwner = gasData.owner ?? sender;
  if (!gasOwner) return false;
  const window = expiration?.$kind === "Validity" ? expiration.Validity : expiration?.$kind === "ValidDuring" ? expiration.ValidDuring : null;
  const references = gasData.payment ?? [];
  if (references.length === 0) return false;
  const signal = AbortSignal.timeout(8_000);
  try {
    // The epoch is read before the gas. Once the window has closed, a pinned
    // reference that is still current afterwards proves the bytes never ran
    // and never can, so the draft may be edited again. The node URL may be
    // load-balanced, so the epoch and gas reads can come from different
    // fullnodes; one full epoch past the window keeps a node that lags at the
    // boundary from hiding a run in the window's last seconds.
    const { response: { epoch, lowestAvailableCheckpoint: floor } } = await client.ledgerService.getServiceInfo({}, { abort: signal });
    const closed = window?.maxEpoch != null && epoch !== undefined && epoch > BigInt(window.maxEpoch) + 1n;
    if (await gasReferencesStillCurrent(client, references, signal)) return closed;
    if (floor === undefined) return false;
    const minEpoch = window?.minEpoch;
    const first = minEpoch == null || epoch === undefined || BigInt(minEpoch) > epoch
      ? undefined
      : await firstEpochCheckpoint(client, BigInt(minEpoch), signal);
    const startCheckpoint = first !== undefined && first >= floor ? first : floor;
    return await walletGasReplaced(client, saved, gasOwner, references, startCheckpoint, signal);
  } catch (error) {
    // History is auxiliary. A retention change or RPC failure cannot prove
    // replacement, so leave the original bytes available for resumption.
    if (!(error instanceof RpcError) && !signal.aborted) throw error;
  }
  return false;
}
