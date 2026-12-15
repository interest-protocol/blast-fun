import { bpsPercent } from "@blast/core/lib/bps.ts";
import { launchpadDeployment, migratorsDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { getLaunch, LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import { MigratorTransactions, venueOf } from "@interest-protocol/blast-sdk/migrators";
import { decodeVaultDelayedEvent, decodeVaultObject, vaultId, type VaultState } from "@interest-protocol/blast-sdk/vault";
import { ObjectError, TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { beforeTransaction } from "../transaction-delay.ts";
import { feeRouteLabel } from "#web/components/launchpad/coin/coin-view.ts";
import { findCurrencyRegistration } from "#web/components/launchpad/launch/chain-facts.ts";
import { reconcileTransaction, signAndSubmitOnce } from "#web/components/launchpad/transaction/execution.ts";
import type { CompletionExpectation, LaunchpadActionAdapter } from "#web/components/launchpad/transaction/preflight.ts";

type FeeSubmission = Parameters<typeof signAndSubmitOnce>[0];

/** Re-read the server session after the wallet prompt. A different tab can
 * switch wallets without changing this tab's connected signer or fee cap. */
export async function signFeeUpdate({ recheckAuthority, readActive, onSigned, ...submission }: FeeSubmission & {
  recheckAuthority: () => Promise<void>;
  readActive: () => Promise<{ address: string | null; signer: string | null }>;
  onSigned: (digest: string) => void;
}) {
  if (!await beforeTransaction("Fee update")) return { status: "rejected" } as const;
  if (submission.review.expiresAtMs != null && submission.review.expiresAtMs <= Date.now()) {
    return { status: "signature-failed", message: "Review expired. Refresh and try again." } as const;
  }
  return signAndSubmitOnce({
    ...submission,
    async onSigned(digest) {
      await recheckAuthority();
      const active = await readActive();
      if (!active.address || normalizeSuiAddress(active.address) !== submission.signer.address ||
        active.signer !== submission.signer.kind || submission.canSubmit?.() === false) {
        throw new Error("Active fee wallet changed");
      }
      onSigned(digest);
    },
  });
}

export type FeeSplit = VaultState["feeSplit"];
type PendingSplit = NonNullable<VaultState["pendingFeeSplit"]>;
export type FeeSplitAction =
  | { kind: "schedule"; current: FeeSplit; next: FeeSplit }
  | { kind: "cancel" | "apply"; pending: PendingSplit };

export type FeeSplitReceipt = Readonly<{
  digest: string;
  kind: FeeSplitAction["kind"];
  maxEpoch: string | null;
}>;

const EDITABLE_ROUTES = ["Owner", "HolderRewards"] as const;
type EditableRoute = (typeof EDITABLE_ROUTES)[number];

export function splitShare(split: FeeSplit, kind: EditableRoute): bigint {
  return split.routes.find(({ destination }) => destination.kind === kind)?.bps ?? 0n;
}

/** Edit the shares in place so the other routes retain both their allocations and order. */
export function editHolderShare(split: FeeSplit, percent: string): FeeSplit | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(percent.trim());
  if (!match) return null;
  const holder = BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  const editable = splitShare(split, "Owner") + splitShare(split, "HolderRewards");
  if (holder > editable) return null;
  const shares = { Owner: editable - holder, HolderRewards: holder };
  const existing = new Set(split.routes.map(({ destination }) => destination.kind));
  const routes = split.routes.map((route) => {
    const { destination } = route;
    return destination.kind === "Owner" || destination.kind === "HolderRewards"
      ? { destination, bps: shares[destination.kind] }
      : route;
  });
  for (const kind of EDITABLE_ROUTES) {
    if (!existing.has(kind)) routes.push({ destination: { kind }, bps: shares[kind] });
  }
  const funded = routes.filter(({ bps }) => bps > 0n);
  return funded.length <= 20 ? { routes: funded } : null;
}

function routeKey({ destination }: FeeSplit["routes"][number]): string {
  return destination.kind === "Address" ? destination.address : destination.kind;
}

export function sameFeeSplit(a: FeeSplit, b: FeeSplit): boolean {
  return a.routes.length === b.routes.length && a.routes.every((route, index) => {
    const other = b.routes[index]!;
    return route.bps === other.bps && routeKey(route) === routeKey(other);
  });
}

export async function readPoolFeeSplit(client: ClientWithCoreApi, deployment: BlastDeployment, launchId: string) {
  const config = launchpadDeployment(deployment);
  const witness = normalizeStructTag(`${config.originalPackageId}::blast_fun::PackageWitness`);
  const derivedVaultId = vaultId(config.vault, witness, launchId);
  const [launch, { objects: [object] }] = await Promise.all([
    getLaunch(client, launchId, config.originalPackageId),
    client.core.getObjects({ objectIds: [derivedVaultId], include: { content: true } }),
  ]);
  if (!object || object instanceof Error || object.owner.$kind !== "Shared" || !object.content) {
    throw new Error("The shared fee vault is unavailable.");
  }
  const vault = decodeVaultObject({
    objectId: object.objectId,
    initialSharedVersion: object.owner.Shared.initialSharedVersion,
    content: object.content, type: object.type,
  }, config.vault);
  if (vault.objectId !== derivedVaultId || launch.lifecycle !== "Migrated" || vault.terms.origin !== launch.objectId ||
      normalizeStructTag(vault.terms.packageWitness) !== witness ||
      vault.memeType !== launch.memeType || vault.quoteType !== launch.quoteType) {
    throw new Error("The vault does not match this graduated coin.");
  }
  const { curveFeeCapId } = launch;
  const cap = curveFeeCapId ? (await client.core.getObjects({ objectIds: [curveFeeCapId] })).objects[0] : null;
  if (curveFeeCapId && (!cap || (cap instanceof Error && !(cap instanceof ObjectError && cap.reason === "deleted")))) {
    throw new Error("The coin’s fee wallet could not be verified.");
  }
  const owner = cap && !(cap instanceof Error) && cap.owner.$kind === "AddressOwner"
    ? normalizeSuiAddress(cap.owner.AddressOwner) : null;
  return { launch, vault, owner };
}

type FeeState = Awaited<ReturnType<typeof readPoolFeeSplit>>;

// The chain permits executing an already approved split. On Coin, only the
// current fee cap holder sees or submits any fee management action.
export function controlsPoolFees(owner: string | null | undefined, address: string | null | undefined): boolean {
  return Boolean(address && owner && owner === normalizeSuiAddress(address));
}

export function isCurrentFeeAction(vault: Pick<VaultState, "feeSplit" | "pendingFeeSplit">, action: FeeSplitAction): boolean {
  const pending = vault.pendingFeeSplit;
  if (action.kind === "schedule") return pending === null && sameFeeSplit(vault.feeSplit, action.current);
  return pending !== null && pending.ready_at_ms === action.pending.ready_at_ms &&
    pending.delay_ms === action.pending.delay_ms && sameFeeSplit(pending.value, action.pending.value);
}


async function buildApply(client: ClientWithCoreApi, deployment: BlastDeployment, vault: VaultState) {
  const { memeType, quoteType, poolId } = vault;
  const config = migratorsDeployment(deployment);
  const [currency, { objects: [pool] }] = await Promise.all([
    findCurrencyRegistration(client, memeType),
    client.core.getObjects({ objectIds: [poolId] }),
  ]);
  if (!currency || !pool || pool instanceof Error || pool.owner.$kind !== "Shared") return null;
  const options = { memeType, quoteType, vault, currency, pool: { objectId: pool.objectId, initialSharedVersion: pool.owner.Shared.initialSharedVersion } };
  const transactions = new MigratorTransactions(config);
  const venue = venueOf(config, vault.venue);
  const { cetus, bluefin } = deployment.sharedObjects;
  if (venue === "cetus" && cetus) return transactions.settleAndApplyCetusFeeSplit({ ...options, cetus });
  if (venue === "bluefin" && bluefin) return transactions.settleAndApplyBluefinFeeSplit({ ...options, bluefinConfig: bluefin.config });
  return null;
}

const feeEvents = { schedule: "DelayedScheduled", cancel: "DelayedCancelled", apply: "DelayedApplied" } as const;

export function feeSplitCompletion(deployment: BlastDeployment, launchId: string, kind: FeeSplitAction["kind"]): CompletionExpectation {
  const config = launchpadDeployment(deployment);
  const witness = `${config.originalPackageId}::blast_fun::PackageWitness`;
  const target = vaultId(config.vault, witness, launchId);
  return { kind: "check", check: ({ events }) => events.some((event) => {
    try {
      const decoded = decodeVaultDelayedEvent(event, config.vault);
      return decoded.name === "FeeSplit" && decoded.kind === feeEvents[kind] && decoded.payload.parent === target;
    } catch {
      return false;
    }
  }) };
}

export async function reconcileFeeSplit(client: ClientWithCoreApi, deployment: BlastDeployment, launchId: string, receipt: FeeSplitReceipt) {
  const { digest, kind, maxEpoch } = receipt;
  const result = await reconcileTransaction({ client, deployment, digest, completion: feeSplitCompletion(deployment, launchId, kind) });
  if (result.status !== "pending") return result;
  if (result.reason === "evidence-missing") {
    return { status: "unverified", message: "Sui recorded the transaction, but Blast could not verify the fee update. Review the current split." } as const;
  }
  if (maxEpoch === null) return result;
  const state = await client.core.getCurrentSystemState().catch(() => null);
  if (!state || BigInt(state.systemState.epoch) <= BigInt(maxEpoch)) return result;
  try {
    // Look up the digest again after the signed expiry, in case it landed during the first check.
    await client.core.getTransaction({ digest });
  } catch (error) {
    if (error instanceof TransactionError && error.reason === "notFound") {
      return { status: "expired", message: "The transaction expired on Sui. Review the current split before trying again." } as const;
    }
  }
  return result;
}

export function poolFeeSplitAdapter(launchId: string): LaunchpadActionAdapter<FeeSplitAction, FeeState & {
  apply: Awaited<ReturnType<typeof buildApply>>;
}> {
  return {
    action: "update the pool fee split",
    affectedReads: () => [`launch:${launchId}`],
    async readFresh({ client, deployment, input, access }) {
      const state = await readPoolFeeSplit(client, deployment, launchId);
      const venue = venueOf(migratorsDeployment(deployment), state.vault.venue);
      const apply = input.kind === "apply" && venue && access.venues[venue].available && state.vault.pendingFeeSplit
        ? await buildApply(client, deployment, state.vault) : null;
      return { value: { ...state, apply }, objects: [] };
    },
    eligibility({ vault, owner, apply }, { input, signer }) {
      if (!controlsPoolFees(owner, signer.address)) {
        return { eligible: false, code: "ineligible", message: "Switch to the wallet that controls this coin’s fees." };
      }
      if (!isCurrentFeeAction(vault, input)) {
        return { eligible: false, code: "stale-route", message: "The fee split changed. Review the current split and try again." };
      }
      if (input.kind === "apply" && !apply) {
        return { eligible: false, code: "ineligible", message: "The pool is unavailable. Try applying the split again later." };
      }
      return { eligible: true };
    },
    preview(_fresh, { input }) {
      return (input.kind === "schedule" ? input.next : input.pending.value).routes.map((route) => ({
        key: routeKey(route), label: feeRouteLabel(route.destination), value: bpsPercent(route.bps),
      }));
    },
    build({ launch, vault, apply }, { input, deployment }) {
      if (input.kind === "apply" && apply) return apply;
      if (input.kind === "apply" || !launch.curveFeeCapId) throw new Error("The fee update is unavailable.");
      const options = {
        memeType: launch.memeType, quoteType: launch.quoteType,
        launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion, mutable: false },
        curveFeeCapId: launch.curveFeeCapId, vault,
      };
      const transactions = new LaunchpadTransactions(launchpadDeployment(deployment));
      return input.kind === "schedule"
        ? transactions.scheduleFeeSplit({ ...options, feeSplit: input.next })
        : transactions.cancelFeeSplit(options);
    },
    async prepare(transaction, _fresh, { client }) {
      const [{ systemState }, { chainIdentifier }] = await Promise.all([
        client.core.getCurrentSystemState(),
        client.core.getChainIdentifier(),
      ]);
      transaction.setExpiration({
        ValidDuring: {
          minEpoch: systemState.epoch, maxEpoch: systemState.epoch,
          minTimestamp: null, maxTimestamp: null,
          chain: chainIdentifier, nonce: crypto.getRandomValues(new Uint32Array(1))[0]!,
        },
      });
      return { transaction };
    },
    completion: { kind: "check", check: () => false },
    completionFor: (_fresh, { deployment, input }) => feeSplitCompletion(deployment, launchId, input.kind),
  };
}
