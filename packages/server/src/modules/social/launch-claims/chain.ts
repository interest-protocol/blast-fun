import { defineBlastDeployment, launchpadDeployment, type BlastDeploymentInput } from "@interest-protocol/blast-sdk/deployments";
import { decodeLaunchObject, LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import { decodeVaultObject } from "@interest-protocol/blast-sdk/vault";
import { TransactionError, type ClientWithCoreApi, type SuiClientTypes } from "@mysten/sui/client";
import { Transaction, type TransactionResult } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import type { LaunchClaimKind } from "@blast/core/modules/social/contracts/launch-claims.ts";
import type { LaunchClaimLeg } from "@blast/core/modules/social/claims/identity.ts";
import { launchClaimEvents, type LaunchClaimEvent, type LaunchClaimPackages } from "@blast/core/modules/social/claims/launch-events.ts";

/**
 * The launch claim's view of Sui (LP-12), on the released Blast deployment: the launch and its
 * live `CurveFeeCap` as the chain holds them, the claim's transaction kind built with the SDK
 * (`LaunchpadTransactions.claimCreatorFees`, `LaunchpadTransactions.claimOwnerBalances`, or both
 * composed from the SDK's calls in one transaction), its dry run and, once it executed, what it did. No call shape or event layout lives here. Nothing
 * here signs.
 */

/** Why a claim would not go, or did not go, through: a value-free label for metrics. */
export type LaunchClaimFailure = Readonly<{ moveAbort: string | null; reason: string }>;

export type LaunchClaimSimulation = Readonly<{ status: "success" }> | Readonly<{ status: "failure"; failure: LaunchClaimFailure }>;

/** What the claim pays, the ledgers it takes and its kind to sign, once the chain showed it is the participant's to make. */
export type LaunchClaimTarget = Readonly<{ kindBytes: Uint8Array; memeType: string; quoteType: string; legs: readonly LaunchClaimLeg[] }>;

export type ExecutedLaunchClaim = Readonly<{
  success: boolean;
  sender: string;
  failure: LaunchClaimFailure | null;
  claims: readonly LaunchClaimEvent[];
  timestampMs: number | null;
}>;

export type LaunchClaimChain = Readonly<{
  packages: LaunchClaimPackages;
  /**
   * The claim `kind` of `launchId` (with `vaultId` for the vault's or both) for `participant`, or
   * null when there is none to make: not a launch of this deployment, a cap the participant does
   * not hold, no vault of this launch, or nothing unclaimed in that ledger (in either, for both).
   * A node failure rejects.
   */
  target(
    input: Readonly<{ launchId: string; kind: LaunchClaimKind; vaultId: string | null; participant: string }>,
    options?: { signal?: AbortSignal },
  ): Promise<LaunchClaimTarget | null>;
  /** Dry-runs the kind as `sender`, checks off: would it abort? */
  simulate(kind: Uint8Array, sender: string, options?: { signal?: AbortSignal }): Promise<LaunchClaimSimulation>;
  /** The executed transaction, or null while the node does not know the digest. */
  executed(digest: string, options?: { signal?: AbortSignal }): Promise<ExecutedLaunchClaim | null>;
}>;

/** An execution error, read: an abort in the launchpad or vault package by its module, else its kind. */
function launchClaimFailure(error: SuiClientTypes.ExecutionError | null | undefined, packages: LaunchClaimPackages): LaunchClaimFailure {
  if (error?.$kind === "MoveAbort") {
    const location = error.MoveAbort.location;
    const ours = location?.package !== undefined && [packages.launchpad, packages.vault].map((id) => normalizeSuiAddress(id)).includes(normalizeSuiAddress(location.package));
    return { moveAbort: null, reason: ours && location?.module ? `abort_${location.module}` : "external_abort" };
  }
  if (error && /insufficient[\s_]*gas/i.test(`${error.$kind} ${error.message}`)) return { moveAbort: null, reason: "insufficient_gas" };
  return { moveAbort: null, reason: error?.$kind ?? "unknown" };
}

type SharedObject = Readonly<{ objectId: string; initialSharedVersion: string; mutable: true; type: string; content: Uint8Array }>;

/** The shared object `objectId` with its content, or null when the node holds no such shared object. */
async function sharedObject(client: ClientWithCoreApi, objectId: string, signal?: AbortSignal): Promise<SharedObject | null> {
  const { objects } = await client.core.getObjects({ objectIds: [objectId], include: { content: true }, signal });
  const object = objects[0];
  if (!object || object instanceof Error || object.owner.$kind !== "Shared" || !object.content) return null;
  return {
    objectId: normalizeSuiAddress(object.objectId),
    initialSharedVersion: String(object.owner.Shared.initialSharedVersion),
    mutable: true,
    type: object.type,
    content: object.content,
  };
}

/** Whether the node shows `capId` owned by `participant`'s address. */
async function holds(client: ClientWithCoreApi, capId: string, participant: string, signal?: AbortSignal): Promise<boolean> {
  const { objects } = await client.core.getObjects({ objectIds: [capId], signal });
  const cap = objects[0];
  return !!cap && !(cap instanceof Error) && cap.owner.$kind === "AddressOwner" && normalizeSuiAddress(cap.owner.AddressOwner) === normalizeSuiAddress(participant);
}

function withLeg(transaction: Transaction | null, leg: LaunchClaimLeg): Readonly<{ transaction: Transaction; legs: LaunchClaimLeg[] }> | null {
  return transaction === null ? null : { transaction, legs: [leg] };
}

/** A decoded object, or null when it is not one of the package's (the SDK's decoder refuses it). */
function decoded<T>(decode: () => T): T | null {
  try {
    return decode();
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

/** The chain reads over a Core API client, for the released deployment `manifest`. */
export function createLaunchClaimChain(input: Readonly<{ client: ClientWithCoreApi; manifest: BlastDeploymentInput }>): LaunchClaimChain {
  const { client } = input;
  const deployment = defineBlastDeployment(input.manifest);
  const launchpad = launchpadDeployment(deployment);
  const packages: LaunchClaimPackages = { launchpad: launchpad.originalPackageId, vault: launchpad.vault.originalPackageId };
  const transactions = new LaunchpadTransactions(launchpad);
  const launchWitness = normalizeStructTag(`${launchpad.originalPackageId}::blast_fun::PackageWitness`);

  type Launch = ReturnType<typeof decodeLaunchObject> & Readonly<{ curveFeeCapId: string }>;
  type Types = Readonly<{ memeType: string; quoteType: string }>;

  /** The curve's claim, or null when its ledger holds nothing for the creator. */
  function curveClaim(launch: Launch, types: Types, recipient: string): Transaction | null {
    if (launch.creatorMemeFees === 0n && launch.creatorQuoteFees === 0n) return null;
    return transactions.claimCreatorFees({
      ...types,
      launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion },
      curveFeeCapId: launch.curveFeeCapId,
      recipient,
    });
  }

  type Vault = ReturnType<typeof decodeVaultObject>;

  /** The launch's own migration vault `vaultId`, or null when the launch has not migrated or it is not this launch's vault. */
  async function launchVault(launch: Launch, types: Types, vaultId: string | null, signal?: AbortSignal): Promise<Vault | null> {
    if (launch.lifecycle !== "Migrated" || vaultId === null) return null;
    const object = await sharedObject(client, vaultId, signal);
    const vault = object && decoded(() => decodeVaultObject(object, launchpad.vault));
    if (!vault || vault.terms.origin !== launch.objectId ||
      normalizeStructTag(vault.terms.packageWitness) !== launchWitness ||
      vault.memeType !== types.memeType || vault.quoteType !== types.quoteType) return null;
    return vault;
  }

  /** The vault's claim, or null when there is no such vault of the launch or it holds nothing for the creator. */
  async function vaultClaim(launch: Launch, types: Types, vaultId: string | null, recipient: string, signal?: AbortSignal): Promise<Transaction | null> {
    const vault = await launchVault(launch, types, vaultId, signal);
    if (vault === null || (vault.ownerMeme === 0n && vault.ownerQuote === 0n)) return null;
    return transactions.claimOwnerBalances({
      ...types,
      vault: { objectId: vault.objectId, initialSharedVersion: vault.initialSharedVersion },
      launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion, mutable: false },
      curveFeeCapId: launch.curveFeeCapId,
      recipient,
    });
  }

  /**
   * Both ledgers in one transaction: the curve's `claim_creator_fees`, then `prove_owner` and the
   * vault's `claim_owner_balances`, each only when its ledger holds something for the creator
   * (a ledger with nothing aborts, and would take the other down with it). The cap goes in by
   * reference to both; the launch is mutable when the curve is claimed in the same transaction.
   * Null when the launch has no such vault or neither ledger holds anything.
   */
  async function allClaims(launch: Launch, types: Types, vaultId: string | null, recipient: string, signal?: AbortSignal): Promise<Readonly<{ transaction: Transaction; legs: LaunchClaimLeg[] }> | null> {
    const vault = await launchVault(launch, types, vaultId, signal);
    if (vault === null) return null;
    const curve = launch.creatorMemeFees !== 0n || launch.creatorQuoteFees !== 0n;
    const owner = vault.ownerMeme !== 0n || vault.ownerQuote !== 0n;
    if (!curve && !owner) return null;
    const transaction = new Transaction();
    const launchRef = { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion };
    const pay = (coins: TransactionResult) => transaction.transferObjects([coins[0]!, coins[1]!], recipient);
    const legs: LaunchClaimLeg[] = [];
    if (curve) {
      pay(transaction.add(transactions.call.claimCreatorFees({ ...types, launch: launchRef, curveFeeCap: launch.curveFeeCapId })));
      legs.push("curve");
    }
    if (owner) {
      const proof = transaction.add(transactions.call.proveOwner({ ...types, launch: { ...launchRef, mutable: curve }, curveFeeCap: launch.curveFeeCapId }));
      pay(transaction.add(transactions.vault.claimOwnerBalances({
        ...types,
        vault: { objectId: vault.objectId, initialSharedVersion: vault.initialSharedVersion },
        proof,
      })));
      legs.push("vault");
    }
    return { transaction, legs };
  }

  async function target(
    claim: Readonly<{ launchId: string; kind: LaunchClaimKind; vaultId: string | null; participant: string }>,
    options: { signal?: AbortSignal } = {},
  ): Promise<LaunchClaimTarget | null> {
    const object = await sharedObject(client, claim.launchId, options.signal);
    const launch = object && decoded(() => decodeLaunchObject(object, packages.launchpad));
    if (!launch || launch.curveFeeCapId === null) return null;
    const recipient = normalizeSuiAddress(claim.participant);
    if (!(await holds(client, launch.curveFeeCapId, recipient, options.signal))) return null;
    const live = { ...launch, curveFeeCapId: launch.curveFeeCapId };
    const types = { memeType: normalizeStructTag(launch.memeType), quoteType: normalizeStructTag(launch.quoteType) };
    const built: Readonly<{ transaction: Transaction; legs: LaunchClaimLeg[] }> | null = claim.kind === "claim_launch_all_fees"
      ? await allClaims(live, types, claim.vaultId, recipient, options.signal)
      : claim.kind === "claim_launch_fees"
        ? withLeg(curveClaim(live, types, recipient), "curve")
        : withLeg(await vaultClaim(live, types, claim.vaultId, recipient, options.signal), "vault");
    if (built === null) return null;
    return { kindBytes: await built.transaction.build({ client, onlyTransactionKind: true }), ...types, legs: built.legs };
  }

  return Object.freeze({
    packages,
    target,
    async simulate(kind, sender, options = {}) {
      const transaction = Transaction.fromKind(kind);
      transaction.setSender(normalizeSuiAddress(sender));
      const result = await client.core.simulateTransaction({ transaction, include: { effects: true }, checksEnabled: false, signal: options.signal });
      const executed = result.$kind === "Transaction" ? result.Transaction : result.FailedTransaction;
      const status = executed?.effects?.status ?? executed?.status;
      if (status?.success) return { status: "success" };
      return { status: "failure", failure: launchClaimFailure(status?.error, packages) };
    },
    async executed(digest, options = {}) {
      let result: SuiClientTypes.TransactionResult<{ effects: true; events: true; transaction: true }>;
      try {
        result = await client.core.getTransaction({ digest, include: { effects: true, events: true, transaction: true }, signal: options.signal });
      } catch (error) {
        if (error instanceof TransactionError && error.reason === "notFound") return null;
        throw error;
      }
      const transaction = result.$kind === "Transaction" ? result.Transaction : result.FailedTransaction;
      const sender = transaction?.transaction?.sender;
      if (!transaction || typeof sender !== "string" || transaction.digest !== digest) return null;
      const status = transaction.effects?.status ?? transaction.status;
      return {
        success: status.success,
        sender: normalizeSuiAddress(sender),
        failure: status.success ? null : launchClaimFailure(status.error, packages),
        claims: launchClaimEvents(transaction.events ?? [], packages),
        timestampMs: transaction.timestampMs,
      };
    },
  });
}
