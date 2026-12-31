import { readLaunchCreation, readMemePublication } from "@interest-protocol/blast-sdk/launchpad";
import { TransactionError, type ClientWithCoreApi, type SuiClientTypes } from "@mysten/sui/client";
import { RpcError, type SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";

import type { LaunchStepPlan, SupersededPlanRow } from "./store.ts";

export type PublishedLaunch = Readonly<{ launchId: string; memeType: string }>;
export type ReadPublishedLaunch = (saved: LaunchStepPlan, signal: AbortSignal) => Promise<PublishedLaunch | null>;
/** A creation transaction the server prepared: its digest and the launchpad lineage it was built against. */
export type LaunchCreationDigest = Readonly<{ digest: string; launchpadOriginalPackageId: string }>;

/** The successful transaction the server prepared with the draft's verified ticket. */
export async function readPublishedLaunch(client: ClientWithCoreApi, creation: LaunchCreationDigest, signal: AbortSignal): Promise<PublishedLaunch | null> {
  try {
    const result = await client.core.getTransaction({ digest: creation.digest, include: { effects: true, objectTypes: true }, signal });
    if (result.$kind !== "Transaction" || result.Transaction.digest !== creation.digest) return null;
    const { launch, memeType } = readLaunchCreation(result.Transaction, creation.launchpadOriginalPackageId);
    return { launchId: launch.objectId, memeType };
  } catch (error) {
    if (error instanceof TransactionError && error.reason === "notFound") return null;
    throw error;
  }
}

/** What the chain holds of a superseded digest, derived from its effects alone. */
export type LandedPlan = Readonly<{ coin_type: string | null; launch_id: string | null; ticket_id: string | null }>;
export type LandedPlanRead =
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "failed" }>
  | Readonly<{ status: "landed"; landed: LandedPlan }>;

/**
 * A superseded digest as the chain answers it: not found (it may still land),
 * failed, or landed with what its effects created. A `create_launch` names its
 * launch and coin; a `publish_coin` names its coin, and its ticket only when the
 * ticket went to the row's creator (a worker's publication delivers it later).
 * A success whose effects do not read as expected is still `landed`: it executed.
 */
export async function readLandedPlan(client: ClientWithCoreApi, row: SupersededPlanRow, signal: AbortSignal): Promise<LandedPlanRead> {
  let result: SuiClientTypes.TransactionResult<{ effects: true; objectTypes: true }>;
  try {
    result = await client.core.getTransaction({ digest: row.digest, include: { effects: true, objectTypes: true }, signal });
  } catch (error) {
    if (error instanceof TransactionError && error.reason === "notFound") return { status: "not_found" };
    throw error;
  }
  if (result.$kind === "FailedTransaction") return { status: "failed" };
  if (result.Transaction.digest !== row.digest) return { status: "not_found" };
  return { status: "landed", landed: landedEffects(result.Transaction, row) };
}

function landedEffects(transaction: SuiClientTypes.Transaction<{ effects: true; objectTypes: true }>, row: SupersededPlanRow): LandedPlan {
  const nothing = { coin_type: null, launch_id: null, ticket_id: null };
  try {
    if (row.step === "create_launch") {
      const { launch, memeType } = readLaunchCreation(transaction, row.launchpadOriginalPackageId);
      return { ...nothing, coin_type: memeType, launch_id: launch.objectId };
    }
    if (row.step === "publish_coin" && row.coreOriginalPackageId) {
      const coin = readMemePublication(transaction, { originalPackageId: row.launchpadOriginalPackageId, core: { originalPackageId: row.coreOriginalPackageId } });
      return { ...nothing, coin_type: coin.memeType, ticket_id: coin.ticket.owner === row.creator ? coin.ticket.objectId : null };
    }
  } catch {
    // Executed, but not as this step's effects read: still landed, with nothing to name.
  }
  return nothing;
}

type GasReference = Readonly<{ objectId: string; version: string | number; digest: string }>;

/**
 * What proves a wallet plan dead without its bytes: the address that pays its
 * gas, the exact gas references it pins, and its validity window (epochs, as
 * decimal strings). Stored with a superseded digest, so the sweep can retire it
 * after the draft has dropped the bytes.
 */
export type PlanFence = Readonly<{
  gas_owner: string | null;
  /** Null when the bytes pin more than `FENCE_GAS_LIMIT`: such a fence is never stored whole, and proves nothing. */
  gas: readonly Readonly<{ objectId: string; version: string; digest: string }>[] | null;
  min_epoch: string | null;
  max_epoch: string | null;
}>;

/** The most gas references a stored fence keeps; bytes that pin more are stored without them. */
export const FENCE_GAS_LIMIT = 16;

const epochOf = (value: string | number | null | undefined): string | null => value == null ? null : String(value);

/** The fence of built bytes (base64 or the SDK's JSON). Throws on bytes that do not parse. */
export function planFence(transaction: string): PlanFence {
  const { gasData, sender, expiration } = Transaction.from(transaction).getData();
  const window = expiration?.$kind === "Validity" ? expiration.Validity : expiration?.$kind === "ValidDuring" ? expiration.ValidDuring : null;
  return {
    gas_owner: gasData.owner ?? sender ?? null,
    gas: (gasData.payment ?? []).map(({ objectId, version, digest }) => ({ objectId, version: String(version), digest })),
    min_epoch: epochOf(window?.minEpoch),
    max_epoch: epochOf(window?.maxEpoch),
  };
}

/** The fence as it is stored: capped at `FENCE_GAS_LIMIT` references, and null for bytes that do not parse. */
export function storedFence(transaction: string): PlanFence | null {
  try {
    const fence = planFence(transaction);
    return fence.gas && fence.gas.length > FENCE_GAS_LIMIT ? { ...fence, gas: null } : fence;
  } catch {
    return null;
  }
}

/** Only an effect proving consumption of the exact reference can invalidate a retained plan. */
function consumed(effects: SuiClientTypes.TransactionEffects, reference: GasReference): boolean {
  return effects.changedObjects.some((change) => change.objectId === reference.objectId
    && change.inputState === "Exists" && change.inputVersion === String(reference.version) && change.inputDigest === reference.digest);
}

function historyProof(entries: SuiClientTypes.ListTransactionsResponse<{ effects: true }>["transactions"], digest: string, references: readonly GasReference[]): "original" | "replaced" | null {
  for (const entry of entries) {
    const transaction = entry.$kind === "Transaction" ? entry.Transaction : entry.FailedTransaction;
    if (transaction.digest === digest) return "original";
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

async function walletGasReplaced(client: SuiGrpcClient, digest: string, gasOwner: string, references: readonly GasReference[], startCheckpoint: bigint, signal: AbortSignal): Promise<boolean> {
  let before: string | null = null;
  for (let page = 0; page < 10; page++) {
    const result: SuiClientTypes.ListTransactionsResponse<{ effects: true }> = await client.core.listTransactions({
      filter: { sender: gasOwner }, include: { effects: true }, limit: 50, order: "descending", before, startCheckpoint, signal,
    });
    const proof = historyProof(result.transactions, digest, references);
    if (proof !== null) return proof === "replaced";
    if (!result.hasNextPage || !result.endCursor || result.endCursor === before) return false;
    before = result.endCursor;
  }
  return false;
}

/**
 * Called after the digest was not found. The history can prove that another
 * transaction consumed an exact gas reference. Missing results from an
 * indexed history cannot prove non-execution. Takes the plan's fence
 * (`planFence`), not its bytes, so a digest the draft no longer holds can be
 * proven dead the same way.
 */
export async function walletPlanFailed(client: SuiGrpcClient, plan: Readonly<{ digest: string; fence: PlanFence }>): Promise<boolean> {
  const { digest, fence } = plan;
  const gasOwner = fence.gas_owner;
  if (!gasOwner) return false;
  const window = { minEpoch: fence.min_epoch, maxEpoch: fence.max_epoch };
  const references = fence.gas ?? [];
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
    const closed = window.maxEpoch != null && epoch !== undefined && epoch > BigInt(window.maxEpoch) + 1n;
    if (await gasReferencesStillCurrent(client, references, signal)) return closed;
    if (floor === undefined) return false;
    const minEpoch = window.minEpoch;
    const first = minEpoch == null || epoch === undefined || BigInt(minEpoch) > epoch
      ? undefined
      : await firstEpochCheckpoint(client, BigInt(minEpoch), signal);
    const startCheckpoint = first !== undefined && first >= floor ? first : floor;
    return await walletGasReplaced(client, digest, gasOwner, references, startCheckpoint, signal);
  } catch (error) {
    // History is auxiliary. A retention change or RPC failure cannot prove
    // replacement, so leave the original bytes available for resumption.
    if (!(error instanceof RpcError) && !signal.aborted) throw error;
  }
  return false;
}

/**
 * Whether a transaction with an epoch window is past it without having run: one node does not know its digest, is a
 * full epoch past the window, and still holds the window's whole history. Bytes without a window never expire.
 * `epochChainChecked` also asks that the node which says where the window starts names the same chain.
 */
export async function expiredWithoutExecution(client: SuiGrpcClient, saved: Readonly<{ transaction: string; digest: string }>, signal: AbortSignal, epochChainChecked = false): Promise<boolean> {
  const expiration = Transaction.from(saved.transaction).getData().expiration;
  const window = expiration?.$kind === "Validity" ? expiration.Validity : expiration?.$kind === "ValidDuring" ? expiration.ValidDuring : null;
  if (!window) return false;
  const { minEpoch, maxEpoch, chain } = window;
  if (minEpoch == null || maxEpoch == null) return false;
  try {
    const lookup = client.ledgerService.batchGetTransactions({
      digests: [saved.digest], readMask: { paths: ["digest"] },
    }, { abort: signal });
    const [headers, transactions] = await Promise.all([lookup.headers, lookup.response]);
    const result = transactions.transactions[0]?.result;
    // gRPC status 5 is NOT_FOUND. The same node must report the digest
    // missing and serve the full window. A service-info call can hit a different node.
    if (result?.oneofKind !== "error" || result.error.code !== 5 || headers["x-sui-chain-id"] !== chain) return false;
    const epoch = headers["x-sui-epoch"];
    const floor = headers["x-sui-lowest-available-checkpoint"];
    if (typeof epoch !== "string" || typeof floor !== "string" || !/^\d+$/.test(epoch) || !/^\d+$/.test(floor) ||
      BigInt(epoch) <= BigInt(maxEpoch) + 1n) return false;
    const { response, headers: epochHeaders } = await client.ledgerService.getEpoch({
      epoch: BigInt(minEpoch), readMask: { paths: ["epoch", "first_checkpoint"] },
    }, { abort: signal });
    if (epochChainChecked && epochHeaders["x-sui-chain-id"] !== chain) return false;
    const first = response.epoch?.firstCheckpoint;
    return response.epoch?.epoch === BigInt(minEpoch) && first !== undefined && BigInt(floor) <= first;
  } catch (error) {
    if (error instanceof RpcError && error.code === "NOT_FOUND") return false;
    throw error;
  }
}

/** A superseded digest's verdict: the chain's answer, or `dead` when its fence proves it can never run. */
export type SupersededVerdict = LandedPlanRead | Readonly<{ status: "dead" }>;

/**
 * Reads a superseded digest and, when the node has not seen it and the row is
 * still open, tries its fence (`walletPlanFailed`). The sweep settles a row
 * from this.
 */
export async function resolveSupersededPlan(client: SuiGrpcClient, row: SupersededPlanRow, signal: AbortSignal): Promise<SupersededVerdict> {
  const read = await readLandedPlan(client, row, signal);
  if (read.status !== "not_found" || row.outcome !== "open" || !row.fence) return read;
  return await walletPlanFailed(client, { digest: row.digest, fence: row.fence }) ? { status: "dead" } : read;
}
