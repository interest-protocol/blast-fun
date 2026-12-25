import { defineBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { decodeRuntimeConfigObject, launchVaultId, LaunchpadTransactions, type LaunchState } from "@interest-protocol/blast-sdk/launchpad";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { addFeeClaims, readLaunchVault } from "@blast/server/modules/social/launch-claims/chain.ts";
import { createFreshLaunchReader, type LaunchReadChain } from "@blast/server/modules/launchpad-coin/fresh.ts";

type Signal = Readonly<{ signal?: AbortSignal }>;

export type CreatorCapsSimulation = Readonly<{ status: "success" }> | Readonly<{ status: "failure"; reason: string }>;

/** What the creator-caps route reads from, and builds against, the released launchpad deployment. */
export type CreatorCapsChain = Readonly<{
  /** The launch as the node shows it now; null when no launch of this deployment has that ID. */
  launch(launchId: string): Promise<LaunchState | null>;
  /** The address owning object `objectId` (a claimed creator cap) now; null when none does. */
  addressOwner(objectId: string, options?: Signal): Promise<string | null>;
  /** Applied signer admissions in the launchpad RuntimeConfig. */
  signerPublicKeys(options?: Signal): Promise<readonly string[]>;
  /**
   * `launch::claim_creator_caps`, both caps sent to `claimant`, as transaction kind bytes. With
   * `fees`, the same transaction first uses the fee cap it was just given to claim what the launch
   * already holds for its creator, on the curve and in its vault; `fees` in the answer says whether
   * there was anything to add.
   */
  kind(input: Readonly<{ launch: LaunchState; claimant: string; attestation: Uint8Array | null; fees: boolean }>, options?: Signal): Promise<Readonly<{ kindBytes: Uint8Array; fees: boolean }>>;
  /** The kind's dry run as `sender`, checks off (a sponsored wallet holds no SUI for gas). */
  simulate(kind: Uint8Array, sender: string, options?: Signal): Promise<CreatorCapsSimulation>;
}>;

export function createCreatorCapsChain(chain: LaunchReadChain): CreatorCapsChain {
  const { core } = chain.client;
  const deployment = launchpadDeployment(defineBlastDeployment(chain.manifest));
  const transactions = new LaunchpadTransactions(deployment);
  const readFresh = createFreshLaunchReader(chain);
  return Object.freeze({
    async launch(launchId) {
      const fresh = await readFresh(launchId);
      if (fresh.status === "unavailable") throw new Error(fresh.reason);
      return fresh.status === "read" ? fresh.launch : null;
    },
    async addressOwner(objectId, options = {}) {
      const { object } = await core.getObject({ objectId, signal: options.signal });
      return object.owner.$kind === "AddressOwner" ? normalizeSuiAddress(object.owner.AddressOwner) : null;
    },
    async signerPublicKeys(options = {}) {
      const { object } = await core.getObject({ objectId: deployment.runtimeConfig.objectId, include: { content: true }, signal: options.signal });
      if (object.owner.$kind !== "Shared") throw new TypeError("the runtime config is not a shared object");
      return decodeRuntimeConfigObject(
        {
          objectId: object.objectId,
          initialSharedVersion: object.owner.Shared.initialSharedVersion,
          type: object.type,
          content: object.content,
        },
        deployment.originalPackageId,
      ).creatorClaimSigners;
    },
    async kind({ launch, claimant, attestation, fees }, options = {}) {
      const recipient = normalizeSuiAddress(claimant);
      const types = { memeType: normalizeStructTag(launch.memeType), quoteType: normalizeStructTag(launch.quoteType) };
      const transaction = new Transaction();
      const caps = transaction.add(transactions.call.claimCreatorCaps({
        ...types,
        launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion },
        accountAttestation: attestation,
      }));
      const vault = fees ? await readLaunchVault(chain.client, deployment, launch, types, launchVaultId(deployment, launch.objectId), options.signal) : null;
      const legs = fees ? addFeeClaims(transaction, transactions, { launch, vault, types, curveFeeCap: caps[0]!, recipient, launchMutable: true }) : [];
      transaction.transferObjects([caps[0]!, caps[1]!], recipient);
      return { kindBytes: await transaction.build({ client: chain.client, onlyTransactionKind: true }), fees: legs.length > 0 };
    },
    async simulate(kind, sender, options = {}) {
      const transaction = Transaction.fromKind(kind);
      transaction.setSender(normalizeSuiAddress(sender));
      const result = await core.simulateTransaction({ transaction, include: { effects: true }, checksEnabled: false, signal: options.signal });
      const executed = result.$kind === "Transaction" ? result.Transaction : result.FailedTransaction;
      const status = executed?.effects?.status ?? executed?.status;
      if (status?.success) return { status: "success" };
      const error = status?.error;
      if (error?.$kind === "MoveAbort") {
        const abort = error.MoveAbort;
        return { status: "failure", reason: `${abort.location?.module ?? "unknown"}:${abort.cleverError?.errorCode ?? abort.abortCode}` };
      }
      return { status: "failure", reason: error?.$kind ?? "unknown" };
    },
  });
}
