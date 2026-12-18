import { readCurrencyRegistration } from "@interest-protocol/blast-sdk";
import { readLaunchCreation, readMemePublication } from "@interest-protocol/blast-sdk/launchpad";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import { match } from "ts-pattern";
import { z } from "zod";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchFundingSchema, launchGasReserve, launchSigningPublishPlanSchema, type LaunchDraftResponse, type LaunchPostQuantumTerms, type LaunchPublishCoin, type LaunchPublishStepKind } from "@blast/core/web/contracts/launch.ts";
import { PublicError, publicErrorCopy } from "#web/lib/errors.ts";

import { readSponsoredBytes } from "#web/lib/sui-signing.ts";
import { findPublishedCurrency, findTransaction, readPublishProgress, savedTransactionFields, sendPublishTransaction, type ConfirmedTransaction, type PublishSigner, type TransactionResult } from "#web/components/social/publish-transaction.ts";
import { recordLaunchPublished, requestLaunchStep, requestPostQuantumPublication, type LaunchApiOptions } from "./launch-client.ts";
import { validPublishingPayment } from "./launch-prepayment.ts";
import { LaunchFundingError } from "./launch-funding.ts";
import { launchSignLabel } from "./launch-publish-labels.ts";
import { signLabelText } from "../create/create-review-model.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const savedSchema = z.strictObject({
  ...savedTransactionFields,
  package: z.string().regex(SUI_OBJECT_ID_PATTERN),
  corePackage: z.string().regex(SUI_OBJECT_ID_PATTERN).optional(),
});
const checkpointSchema = z.strictObject({
  version: z.number().int().positive(),
  transactions: z.strictObject({
    publish_coin: savedSchema.optional(),
    register_currency: savedSchema.optional(),
    create_launch: savedSchema.optional(),
  }),
});
type Saved = z.infer<typeof savedSchema>;
type Checkpoint = z.infer<typeof checkpointSchema>;

export type LaunchPublishInput = Readonly<{
  api: LaunchApiOptions;
  client: ClientWithCoreApi;
  storage: Storage;
  draftId: string;
  version: number;
  creator: string;
  fee: PublishSigner["fee"];
  launchSuiMist?: bigint;
  postQuantum?: LaunchPostQuantumTerms;
  paymentState?: LaunchDraftResponse["payment_state"];
  sign: PublishSigner["sign"];
  /** The step now running, for the progress sheet. */
  progress(step: LaunchPublishStepKind): void;
  onConfirmed?(step: LaunchPublishStepKind, digest: string): void;
  /** The draft as the server recorded its launch. */
  recorded?(draft: LaunchDraftResponse): void;
}>;

export const launchProgressKey = (draftId: string, creator: string) => `blast:launch:publish:v1:${creator}:${draftId}`;

/**
 * Publishes a finished launch draft: the coin, its registration (skipped
 * when the registry already shares it), then the launch with the first buy.
 * Each transaction is saved before it is broadcast and a retry reuses its
 * digest, so a closed tab or a lost answer never sends a step twice.
 * Answers the launch id once the server recorded it.
 */
export function publishLaunch(input: LaunchPublishInput): Promise<string> {
  return publishSteps(input).catch((error: unknown) => {
    if (error instanceof LaunchAlreadyCreated) return recordConfirmedLaunch(input, error.launchId);
    throw error;
  });
}

/**
 * The server found this draft's launch on chain, from bytes an earlier
 * approval signed (`draft_published` with `published_launch_id`). Nothing
 * more is signed: the launch is recorded as it is.
 */
class LaunchAlreadyCreated extends Error {
  readonly launchId: string;
  constructor(launchId: string) {
    super("This launch already exists.");
    this.launchId = launchId;
  }
}

function alreadyCreated(code: string, error: Readonly<Record<string, unknown>>): string | null {
  const launchId = error.published_launch_id;
  return code === "draft_published" && typeof launchId === "string" && SUI_OBJECT_ID_PATTERN.test(launchId) ? launchId : null;
}

async function publishSteps(input: LaunchPublishInput): Promise<string> {
  const checkpoint = loadProgress(input);
  const { coin, launchpad } = input.postQuantum
    ? await publishWithWorker(input, input.postQuantum)
    : await publishFromWallet(input, checkpoint);

  input.api.signal?.throwIfAborted();
  input.progress("register_currency");
  let currency = await findPublishedCurrency(input, coin.coin_type, checkpoint.transactions.register_currency);
  if (!currency) {
    try {
      const registration = await confirmStep(input, checkpoint, "register_currency", {
        coin_type: coin.coin_type,
        currency: coin.currency,
      });
      const shared = readCurrencyRegistration(registration, coin.coin_type);
      currency = { objectId: shared.objectId, initialSharedVersion: String(shared.initialSharedVersion) };
    } catch (error) {
      input.api.signal?.throwIfAborted();
      // Registration is permissionless; Blast's worker may have shared the currency first.
      currency = await findPublishedCurrency(input, coin.coin_type, checkpoint.transactions.register_currency);
      if (!currency) throw error;
    }
  }

  if (!currency) throw new PublicError("The coin registration could not be confirmed. Retry to resume.");
  const created = await confirmStep(input, checkpoint, "create_launch", {
    ...coin,
    currency: { object_id: currency.objectId, initial_shared_version: String(currency.initialSharedVersion) },
  });
  const launchId = readLaunchCreation(created, launchpad).launch.objectId;

  return recordConfirmedLaunch(input, launchId);
}

type RecoveryInput = Pick<LaunchPublishInput, "api" | "creator" | "draftId" | "storage" | "recorded">;

/** A saved plan alone cannot prove the wallet paid for a step. */
export async function launchReceipt(
  input: Pick<LaunchPublishInput, "client" | "creator" | "draftId" | "storage" | "version">,
  progress?: LaunchDraftResponse["launch_progress"],
) {
  // A new device can recover the same digests from the account-owned draft.
  if (progress && progress.creator !== input.creator) throw new PublicError("Use the original launching wallet.");
  // The draft read can precede this wallet saving a later step in another tab.
  // Prefer the server's creation digest, then the validated local checkpoint.
  const local = progress?.create_launch ? undefined : loadProgress(input).transactions;
  const creationStep = progress?.create_launch ?? local?.create_launch;
  let unconfirmed = false;
  const confirmed = async (step?: Pick<Saved, "digest">) => {
    if (!step) return null;
    let result = await findTransaction(input.client, step.digest);
    if (!result) {
      // A submitted transaction may take a moment to appear on another node.
      await new Promise(resolve => setTimeout(resolve, 1_000));
      result = await findTransaction(input.client, step.digest);
      if (!result) unconfirmed = true;
    }
    return result?.$kind === "Transaction" && result.Transaction.digest === step.digest ? result.Transaction : null;
  };
  const creation = await confirmed(creationStep);
  if (creation && creationStep) {
    return { launchId: readLaunchCreation(creation, creationStep.package).launch.objectId };
  }
  const publication = progress?.publish_coin ?? local?.publish_coin;
  if (publication?.corePackage) {
    const transaction = await confirmed(publication);
    if (transaction) {
      const coin = readMemePublication(transaction, { originalPackageId: publication.package, core: { originalPackageId: publication.corePackage } });
      if (coin.ticket.owner === input.creator) return { launchId: null, coinPublished: true, unconfirmed };
    }
  }
  return unconfirmed ? { launchId: null, coinPublished: false, unconfirmed } : null;
}

/** A paid launch may only be missing its server record. Never prepare or sign a step here. */
export async function recordConfirmedLaunch(input: RecoveryInput, launchId: string): Promise<string> {
  input.api.signal?.throwIfAborted();
  const recorded = await recordLaunchPublished(input.api, input.draftId, launchId);
  if (recorded.status !== "ok") {
    throw new PublicError("Your coin is trading. Its cover and links couldn’t save yet; retry to finish without launching again.", recorded);
  }
  input.recorded?.(recorded.body);
  try {
    input.storage.removeItem(launchProgressKey(input.draftId, input.creator));
  } catch {
    // The launch is recorded; storage cleanup cannot undo it.
  }
  return launchId;
}

async function publishFromWallet(input: LaunchPublishInput, checkpoint: Checkpoint) {
  const publication = await confirmStep(input, checkpoint, "publish_coin", null);
  const saved = checkpoint.transactions.publish_coin!;
  const launchpad = saved.package;
  if (!saved.corePackage) throw new PublicError("This coin belongs to an earlier Blast deployment. Keep the draft and contact support.");
  const coin = readMemePublication(publication, { originalPackageId: launchpad, core: { originalPackageId: saved.corePackage } });
  if (coin.ticket.owner !== input.creator) throw new PublicError("This publication did not deliver the launch ticket to your wallet.");
  const ref = ({ objectId, version, digest }: { objectId: string; version: string; digest: string }) =>
    ({ object_id: objectId, version, digest });
  return {
    launchpad,
    coin: { coin_type: coin.memeType, currency: ref(coin.pendingCurrency), ticket: ref(coin.ticket), sealed_treasury_cap: ref(coin.sealedTreasuryCap) },
  };
}

async function workerStep(input: LaunchPublishInput, terms: LaunchPostQuantumTerms, paid: boolean) {
  input.api.signal?.throwIfAborted();
  const request = () => requestPostQuantumPublication(input.api, input.draftId, input.version, input.creator, terms);
  let response = await request();
  // A transient failure between recording payment and delivering the ticket
  // can be resumed from the server's pinned transaction. Never retry signing.
  if (paid && response.status === "refused" && response.code === "service_unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1_000));
    input.api.signal?.throwIfAborted();
    input.progress("publish_coin"); // Recheck the editor before resuming.
    response = await request();
  }
  if (response.status === "refused" && response.code === "insufficient_gas") {
    const funding = launchFundingSchema.safeParse(response.error.funding);
    if (funding.success) throw new LaunchFundingError(input.creator, funding.data);
  }
  if (response.status === "refused") throw new PublicError(refusalMessage(response.code, response.error), response);
  if (response.status !== "ok") throw new PublicError("Blast couldn’t confirm delivery to your wallet. Try again.", response);
  if ("refunded" in response.body) throw new PublicError("Publishing failed. Your publishing fee was refunded. Start a new draft.");
  return response.body;
}

async function publishWithWorker(input: LaunchPublishInput, terms: LaunchPostQuantumTerms) {
  input.progress("publish_coin");
  let step = await workerStep(input, terms, input.paymentState === "paid");
  if ("payment" in step) {
    if (step.draft_id !== input.draftId || step.version !== input.version || step.worker !== terms.worker ||
        step.fee_mist !== terms.fee_mist || (input.paymentState && input.paymentState !== "waiting")) {
      throw new PublicError("Publishing terms changed. Reload your draft.");
    }
    const tx = Transaction.from(step.payment.transaction);
    const bytes = await tx.build();
    const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
    if (digest !== step.payment.digest || !validPublishingPayment(tx, input.creator, terms)) {
      throw new PublicError("Couldn’t verify the publishing payment. Reload your draft.");
    }
    let paid = await findTransaction(input.client, digest);
    if (!paid) {
      await assertGasCovered(input.client, input.creator, tx, "create_launch", (input.launchSuiMist ?? 0n) + BigInt(terms.fee_mist));
      // The server persists these exact bytes before returning them. Never
      // overwrite the coin publication checkpoint with the payment digest.
      paid = await sendPublishTransaction(input, { bytes: toBase64(bytes), digest }, {
        fee: "wallet", keep() {}, drop() {},
        cancelled: "Payment cancelled. Resume to pay and publish.",
        unconfirmed: "Payment unconfirmed. Resume to check it.",
      });
    }
    if (paid.$kind !== "Transaction") throw new PublicError("Payment failed. Resume to retry.");
    if (paid.Transaction.digest !== digest) {
      throw new PublicError("Payment unconfirmed. Resume to check it.");
    }
    step = await workerStep(input, terms, true);
    if ("payment" in step) throw new PublicError("Payment unconfirmed. Resume to check it.");
  }
  return { launchpad: step.launchpad_original_package_id, coin: step.coin };
}

async function confirmStep(input: LaunchPublishInput, checkpoint: Checkpoint, step: LaunchPublishStepKind, coin: LaunchPublishCoin | null): Promise<ConfirmedTransaction> {
  input.api.signal?.throwIfAborted();
  input.progress(step);
  const saved = checkpoint.transactions[step];
  let existing = saved ? await findTransaction(input.client, saved.digest) : null;
  const result = existing ?? await signAndSubmit(input, checkpoint, step, coin).catch(async (error: unknown) => {
    // The submitted step can land while its replacement is being priced.
    if (saved && error instanceof LaunchFundingError) {
      existing = await findTransaction(input.client, saved.digest);
      if (existing) return existing;
    }
    throw error;
  });
  return match(result)
    .with({ $kind: "Transaction" }, ({ Transaction: transaction }) => {
      input.onConfirmed?.(step, transaction.digest);
      return transaction;
    })
    .with({ $kind: "FailedTransaction" }, async () => {
      delete checkpoint.transactions[step];
      saveProgress(input, checkpoint);
      // Bytes from a version the draft moved past, found already failed on
      // chain: that is not news for this attempt, which builds its own step and
      // goes on. A step this attempt signed and lost is the creator's news,
      // carried or not.
      if (existing && saved?.carried) return confirmStep(input, checkpoint, step, coin);
      throw new PublicError(`${signLabelText(launchSignLabel(step, ""))} failed on-chain.`);
    })
    .exhaustive();
}

async function signAndSubmit(input: LaunchPublishInput, checkpoint: Checkpoint, step: LaunchPublishStepKind, coin: LaunchPublishCoin | null): Promise<TransactionResult> {
  const prepared = await prepare(input, step, coin);
  input.api.signal?.throwIfAborted();
  const confirmed = await findTransaction(input.client, prepared.digest);
  // Only now: a step that already landed has been paid for, so its budget says
  // nothing about the wallet that has to cover the next one.
  if (!confirmed && prepared.reservationId === undefined) {
    await assertGasCovered(input.client, input.creator, Transaction.from(fromBase64(prepared.bytes)), step, input.launchSuiMist);
  }

  checkpoint.transactions[step] = prepared;
  saveProgress(input, checkpoint);
  if (confirmed) return confirmed;
  return sendPublishTransaction(input, prepared, {
    cancelled: "Launching was cancelled in your wallet.",
    unconfirmed: "Blast could not confirm this step.",
    fee: "wallet",
    keep: () => {
      checkpoint.transactions[step] = prepared;
      saveProgress(input, checkpoint);
    },
    drop: () => {
      delete checkpoint.transactions[step];
      saveProgress(input, checkpoint);
    },
  });
}

/** The refusal's words for the creator. The draft and finished steps are always kept; the paused sheet's note says so, once. */
export function refusalMessage(code: string, error: Readonly<Record<string, unknown>>): string {
  if (code === "creator_x_not_found" || code === "creator_x_unavailable") return publicErrorCopy(code);
  if (code === "draft_incomplete") return "Finish the highlighted fields first.";
  if (code === "draft_published") return "This coin was already created, from this draft on another device. Finish there, or start a new launch.";
  if (code === "draft_conflict") return "This draft changed in another tab. Reload to see the latest version.";
  if (code === "blocked_term") return "The name, ticker or description uses a word Blast doesn’t allow. Change it and retry.";
  if (code === "publish_unavailable") return "Launching isn’t available right now.";
  if (code === "insufficient_first_buy") return "Your wallet holds less than your first buy. Lower it or add funds, then launch again.";
  if (code === "dry_run_failed") return "Sui would reject this launch, so nothing was signed. Check your first buy and amounts, then retry.";
  if (code === "rate_limited" || code === "budget_exceeded") {
    return error.reason === "daily_limit"
      ? "You’ve reached today’s launch limit. Try again after 00:00 UTC."
      : "Launching is limited right now. Try again shortly.";
  }
  if (code === "service_unavailable") return "Blast couldn’t prepare this launch step. Try again.";
  return "Launching was refused.";
}

function walletSui(client: ClientWithCoreApi, creator: string) {
  return client.core.getBalance({ owner: creator, coinType: SUI_COIN_TYPE })
    .then((read) => BigInt(read.balance.balance))
    .catch(() => null);
}

/**
 * The creator pays launch gas (owner ruling 2026-12-05), so a wallet that
 * cannot cover the built transaction is told the amount before it signs. A
 * balance that cannot be read does not stop the launch: the server already
 * built this transaction against the wallet's own coins.
 */
export async function assertGasCovered(client: ClientWithCoreApi, creator: string, transaction: Transaction, step: LaunchPublishStepKind, launch = 0n): Promise<void> {
  const budget = transaction.getData().gasData.budget;
  if (budget === null) return;
  const owned = await walletSui(client, creator);
  const gas = launchGasReserve(step, BigInt(budget));
  // Registration spends none of the launch's own SUI, so it needs only gas.
  const own = step === "register_currency" ? 0n : launch;
  if (owned === null || owned >= gas + own) return;
  throw new LaunchFundingError(creator, { kind: "gas", balance_mist: String(owned), launch_mist: String(own), gas_mist: String(gas) });
}

async function prepare(input: LaunchPublishInput, step: LaunchPublishStepKind, coin: LaunchPublishCoin | null): Promise<Saved> {
  const response = await requestLaunchStep(input.api, input.draftId, input.version, input.creator, step, coin, input.fee);
  if (response.status === "refused" && response.code === "insufficient_gas") {
    const parsed = launchFundingSchema.safeParse(response.error.funding);
    const funding = parsed.success ? parsed.data : { kind: "gas" as const, gas_mist: null, launch_mist: "0", balance_mist: null };
    if (step === "publish_coin" && input.fee === "wallet" && funding.kind === "gas" && !parsed.success) {
      funding.gas_mist = String(launchGasReserve(step, 0n));
      funding.launch_mist = String(input.launchSuiMist ?? 0n);
    }
    if (funding.balance_mist === null) funding.balance_mist = (await walletSui(input.client, input.creator))?.toString() ?? null;
    throw new LaunchFundingError(input.creator, funding, response.requestId);
  }
  const plan = match(response)
    .with({ status: "ok" }, ({ body }) => {
      const parsed = launchSigningPublishPlanSchema.safeParse(body);
      if (!parsed.success) throw new PublicError("The server returned an invalid launch step.", { code: "invalid_response" });
      return parsed.data;
    })
    .with({ status: "refused" }, ({ code, error, requestId }) => {
      const launchId = alreadyCreated(code, error);
      if (launchId) throw new LaunchAlreadyCreated(launchId);
      // The refusal's reason (a sponsor's `gas_cap_exceeded`, say) rides on the code line.
      throw new PublicError(refusalMessage(code, error), { code, requestId, reason: error.reason });
    })
    .with({ status: "error" }, ({ requestId, code, httpStatus }) => {
      if (code === "invalid_response") throw new PublicError("The server returned an invalid launch step.", { code });
      throw new PublicError("The launch step couldn’t load.", { code: code ?? "invalid_response", httpStatus, requestId });
    })
    .exhaustive();
  const planned = plan.steps[0]!;
  if (plan.draft_id !== input.draftId || plan.version !== input.version || planned.kind !== step) {
    throw new PublicError("The server returned an invalid launch step.", { code: "invalid_response" });
  }
  const transaction = Transaction.from(planned.transaction);
  if (transaction.getData().sender !== input.creator) throw new PublicError("The launching wallet changed. Sign in with the original wallet.");
  const packages = { package: plan.launchpad_original_package_id, corePackage: plan.core_original_package_id };
  if (!planned.sponsorship) {
    // The creator pays this step, and the server returned a fully resolved
    // transaction, so its own bytes are what the wallet signs. A draft part-published
    // while Blast still paid keeps its sponsorship, so this follows the plan, not `input.fee`.
    const own = await transaction.build({ client: input.client });
    return { bytes: toBase64(own), digest: TransactionDataBuilder.getDigestFromBytes(own), ...packages };
  }
  const kind = await transaction.build({ client: input.client, onlyTransactionKind: true });
  const bytes = readSponsoredBytes(planned.sponsorship.transaction_bytes, kind, input.creator);
  if (!bytes) throw new PublicError("The sponsor changed the launch transaction. Nothing was signed.");
  return { bytes: toBase64(bytes), digest: TransactionDataBuilder.getDigestFromBytes(bytes), reservationId: planned.sponsorship.reservation_id, ...packages };
}

function loadProgress(input: Pick<LaunchPublishInput, "storage" | "creator" | "draftId" | "version">): Checkpoint {
  const raw = input.storage.getItem(launchProgressKey(input.draftId, input.creator));
  if (!raw) return { version: input.version, transactions: {} };
  return readPublishProgress(raw, checkpointSchema, input.version, {
    invalid: "Saved launch progress is invalid. Keep this draft and contact support.",
    changed: "This draft changed after launching started. Resume the original saved settings.",
  // Every step: one that landed is the launch, the coin or the registration
  // that exists, whichever version asked for it, and one that did not is
  // rebuilt for the draft as it is now.
  }, ["publish_coin", "register_currency", "create_launch"]);
}

function saveProgress(input: LaunchPublishInput, checkpoint: Checkpoint): void {
  // Only bytes and digests persist; wallet keys and signatures never do.
  input.storage.setItem(launchProgressKey(input.draftId, input.creator), JSON.stringify(checkpoint));
}
