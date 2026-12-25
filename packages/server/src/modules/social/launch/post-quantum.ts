import { deploymentFingerprint, launchpadDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { readMemePublication } from "@interest-protocol/blast-sdk/launchpad";
import { TransactionError, type SuiClientTypes } from "@mysten/sui/client";
import { RpcError, type SuiGrpcClient } from "@mysten/sui/grpc";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";

import {
  launchPostQuantumTermsSchema,
  type LaunchOwnedObject,
  type LaunchPostQuantumDelivery,
  type LaunchPostQuantumTerms,
} from "@blast/core/modules/social/contracts/launch.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { withNamedSuiErrors } from "@blast/core/lib/sui/errors.ts";
import { addTreasuryPayment, type TreasuryPayment } from "../promotions/payment.ts";
import { waitForStep } from "../route-kit/after-step.ts";

export type PublisherTransaction = Readonly<{ transaction: string; digest: string }>;
type HandedOver = Pick<LaunchPostQuantumDelivery["coin"], "ticket" | "sealed_treasury_cap">;
export type WorkerHandoff = PublisherTransaction & Readonly<{
  /** The coin's references as this handoff takes them, once an earlier one that failed has moved them on. */
  moved?: HandedOver;
  /** What the treasury is due of a fee the creator pays with the launch, not before (`treasuryShare`). */
  treasuryMist?: string;
}>;

export type EffectsTransaction = SuiClientTypes.Transaction<{ effects: true; objectTypes: true }>;
const PUBLISH_GAS_BUDGET = 2_000_000_000n;
export const HANDOFF_GAS_BUDGET = 100_000_000n;
const effectsFields = { effects: true, objectTypes: true } as const;

export function postQuantumSignerFromEnvironment(environment: Readonly<Record<string, string | undefined>>) {
  const secret = environment.LAUNCH_POST_QUANTUM_WORKER_KEY?.trim();
  const fee = environment.LAUNCH_POST_QUANTUM_FEE_MIST?.trim();
  if (!secret && !fee) return null;
  try {
    if (secret) {
      const signer = MLDSA65Keypair.fromSecretKey(secret);
      const terms = launchPostQuantumTermsSchema.safeParse({ worker: signer.toSuiAddress(), fee_mist: fee });
      if (terms.success) return { signer, terms: terms.data, requirePrepayment: environment.LAUNCH_POST_QUANTUM_REQUIRE_PREPAYMENT === "true" };
    }
  } catch {
    // Key parsers can include input in errors. Report only the failure category.
  }
  observeMetric("social.source", { source: "launch_post_quantum", outcome: "unavailable", error: "invalid_config" });
  return null;
}

export function createPostQuantumPublisher(client: SuiGrpcClient, signer: MLDSA65Keypair, terms: LaunchPostQuantumTerms, treasury: string | null = null) {
  const address = signer.toSuiAddress();
  if (address !== terms.worker) throw new Error("Post-quantum publisher terms do not match its signer.");

  async function read(digest: string, signal: AbortSignal) {
    try {
      return await client.core.getTransaction({ digest, include: effectsFields, signal });
    } catch (error) {
      if (error instanceof TransactionError && error.reason === "notFound") return null;
      throw error;
    }
  }

  return {
    terms,
    /** Receives what a prepaid fee leaves once its coin is published (`treasuryShare`); null keeps it with the worker. */
    treasury,
    read,
    /** Until the node that builds the worker's next transaction shows this one. */
    shown: (digest: string, signal: AbortSignal) => waitForStep(client, digest, signal),
    async expiredWithoutExecution(saved: PublisherTransaction, signal: AbortSignal): Promise<boolean> {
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
        const { response } = await client.ledgerService.getEpoch({
          epoch: BigInt(minEpoch), readMask: { paths: ["epoch", "first_checkpoint"] },
        }, { abort: signal });
        const first = response.epoch?.firstCheckpoint;
        return response.epoch?.epoch === BigInt(minEpoch) && first !== undefined && BigInt(floor) <= first;
      } catch (error) {
        if (error instanceof RpcError && error.code === "NOT_FOUND") return false;
        throw error;
      }
    },
    async prepare(transaction: Transaction, signal: AbortSignal, budget = PUBLISH_GAS_BUDGET): Promise<PublisherTransaction> {
      // Pin the empty list so the SDK cannot fall back to shared Coin<SUI> objects.
      transaction.setSender(address);
      transaction.setGasOwner(address);
      transaction.setGasPayment([]);
      transaction.setGasBudget(budget);
      signal.throwIfAborted();
      const bytes = await withNamedSuiErrors(transaction.build({ client }));
      signal.throwIfAborted();
      return { transaction: await Transaction.from(bytes).toJSON(), digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
    },
    async execute(saved: PublisherTransaction, signal: AbortSignal): Promise<EffectsTransaction> {
      const confirmed = await read(saved.digest, signal);
      const transaction = Transaction.from(saved.transaction);
      const gas = transaction.getData().gasData;
      const budget = gas.budget;
      if (transaction.getData().sender !== address || gas.owner !== address || gas.payment?.length !== 0 || !budget) {
        throw new SocialRouteError("publish_unavailable");
      }
      const bytes = await transaction.build();
      if (TransactionDataBuilder.getDigestFromBytes(bytes) !== saved.digest) throw new SocialRouteError("publish_unavailable");
      const result = confirmed ?? await (async () => {
        const { balance } = await client.core.getBalance({ owner: address, coinType: SUI_COIN_TYPE, signal });
        if (BigInt(balance.addressBalance) < BigInt(budget)) throw new SocialRouteError("publish_unavailable");
        const { signature } = await signer.signTransaction(bytes);
        return client.core.executeTransaction({ transaction: bytes, signatures: [signature], include: effectsFields, signal });
      })();
      if (result.$kind !== "Transaction" || result.Transaction.digest !== saved.digest) {
        throw new SocialRouteError("publish_unavailable");
      }
      return result.Transaction;
    },
  };
}

export type PostQuantumPublisher = ReturnType<typeof createPostQuantumPublisher>;

type Publication = Readonly<{
  deployment: BlastDeployment;
  fingerprint?: string;
  terms: LaunchPostQuantumTerms;
  published: EffectsTransaction;
}>;

export function readWorkerPublication(input: Publication): LaunchPostQuantumDelivery {
  if (deploymentFingerprint(input.deployment) !== input.fingerprint) throw new SocialRouteError("publish_unavailable");
  const launchpad = launchpadDeployment(input.deployment);
  return readPinnedPublication(input.published, input.terms, launchpad.originalPackageId, launchpad.core.originalPackageId);
}

// Delivery is still owed after an upgrade. Only the original package IDs
// stored on the server when this exact publication was built authenticate it.
export function readPinnedPublication(published: EffectsTransaction, terms: LaunchPostQuantumTerms,
  originalPackageId: string, corePackageId: string | undefined): LaunchPostQuantumDelivery {
  if (!corePackageId) throw new SocialRouteError("publish_unavailable");
  const coin = readMemePublication(published, { originalPackageId, core: { originalPackageId: corePackageId } });
  if (coin.ticket.owner !== terms.worker) throw new SocialRouteError("publish_unavailable");
  const ref = (object: { objectId: string; version: string | number; digest: string }) => ({
    object_id: object.objectId, version: String(object.version), digest: object.digest,
  });
  return {
    launchpad_original_package_id: originalPackageId,
    coin: {
      coin_type: coin.memeType,
      ticket: ref(coin.ticket),
      sealed_treasury_cap: ref(coin.sealedTreasuryCap),
      currency: ref(coin.pendingCurrency),
    },
  };
}

/**
 * What a post-quantum fee leaves for the treasury: the fee without the gas its
 * publication used and the most the handoff may use. A prepaid fee goes to the
 * worker, not the treasury, so that a failed publication can be refunded; the
 * handoff then sends this on. A fee paid with the launch is split there.
 */
export function treasuryShare(feeMist: string, published: EffectsTransaction): bigint {
  const { computationCost, storageCost, storageRebate } = published.effects.gasUsed;
  const share = BigInt(feeMist) - BigInt(computationCost) - BigInt(storageCost) + BigInt(storageRebate) - HANDOFF_GAS_BUDGET;
  return share > 0n ? share : 0n;
}

export function workerHandoffTransaction(coin: HandedOver, recipient: string, payment: Pick<TreasuryPayment, "treasury" | "amountMist"> | null = null): Transaction {
  const tx = new Transaction();
  const owned = ({ object_id, version, digest }: LaunchOwnedObject) => tx.objectRef({ objectId: object_id, version, digest });
  tx.transferObjects([owned(coin.ticket), owned(coin.sealed_treasury_cap)], recipient);
  if (payment && payment.amountMist > 0n) addTreasuryPayment(tx, payment);
  return tx;
}

/** What a handoff that failed leaves the worker: Sui moves an owned object to a new version even when the transaction aborts. */
export function afterFailedHandoff(coin: HandedOver, failed: EffectsTransaction): HandedOver {
  function kept(object: LaunchOwnedObject): LaunchOwnedObject {
    const change = failed.effects.changedObjects.find((entry) => entry.objectId === object.object_id);
    if (!change?.outputVersion || !change.outputDigest) throw new SocialRouteError("publish_unavailable");
    return { object_id: object.object_id, version: change.outputVersion, digest: change.outputDigest };
  }

  return { ticket: kept(coin.ticket), sealed_treasury_cap: kept(coin.sealed_treasury_cap) };
}

export function readWorkerHandoff(publication: LaunchPostQuantumDelivery, handoff: WorkerHandoff, delivered: EffectsTransaction, recipient: string): LaunchPostQuantumDelivery {
  const effects = delivered.effects;
  const sent = handoff.moved ?? publication.coin;
  function received(object: LaunchOwnedObject): LaunchOwnedObject {
    const change = effects.changedObjects.find((entry) => entry.objectId === object.object_id);
    if (!change || change.inputVersion !== object.version || change.inputDigest !== object.digest ||
      change.outputOwner?.$kind !== "AddressOwner" || change.outputOwner.AddressOwner !== recipient ||
      change.outputState !== "ObjectWrite" || !change.outputVersion || !change.outputDigest) {
      throw new SocialRouteError("publish_unavailable");
    }
    return { object_id: object.object_id, version: change.outputVersion, digest: change.outputDigest };
  }

  return { ...publication, coin: { ...publication.coin, ticket: received(sent.ticket), sealed_treasury_cap: received(sent.sealed_treasury_cap) } };
}
