import { readCurrencyRegistration } from "@interest-protocol/blast-sdk";
import { readLaunchCreation, readMemePublication } from "@interest-protocol/blast-sdk/launchpad";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import { match } from "ts-pattern";
import { z } from "@blast/core/lib/zod.ts";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchFundingSchema, launchGasReserve, launchSigningPublishPlanSchema, type LaunchDraftResponse, type LaunchPostQuantumTerms, type LaunchPublishCoin, type LaunchPublishStepKind } from "@blast/core/web/contracts/launch.ts";
import { PublicError, publicErrorCopy } from "#web/lib/errors.ts";

import { readSponsoredBytes } from "#web/lib/sponsored-bytes.ts";
import { findPublishedCurrency, findTransaction, readPublishProgress, savedTransactionFields, sendPublishTransaction, type ConfirmedTransaction, type PublishSigner, type TransactionResult } from "#web/components/social/publish-transaction.ts";
import { pastStopping, type TransactionPress } from "#web/components/social/transaction-delay.ts";
import { recordLaunchPublished, requestLaunchStep, requestPostQuantumPublication, type LaunchApiOptions } from "./launch-client.ts";
import { validPublishingPayment } from "./launch-prepayment.ts";
import { LaunchFundingError } from "./launch-funding.ts";
import { launchSignLabel } from "./launch-publish-labels.ts";
import { signLabelText } from "../create/create-review-model.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { launchQuoteFields, planExpiresAtMs, routedLines, type LaunchPayPlan, type PayCoin } from "./launch-pay-plan.ts";
import { dryRunReason, LaunchPriceChanged, quoteExpired, routedRefusal } from "./launch-pay-refusal.ts";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const savedSchema = z.strictObject({
  ...savedTransactionFields,
  package: z.string().regex(SUI_OBJECT_ID_PATTERN),
  corePackage: z.string().regex(SUI_OBJECT_ID_PATTERN).optional(),
  /** A routed `create_launch`: when its first quote expires. Bytes past it that never landed are dropped. */
  routeExpiresAtMs: z.number().int().positive().optional(),
  /**
   * Whether the wallet signed these bytes: false while they wait for the wallet, true once it signed.
   * Unsigned bytes can never land; bytes saved without it (older checkpoints, the server's) may have.
   */
  signed: z.boolean().optional(),
});
/** How many replaced `create_launch` digests a checkpoint remembers. */
const SUPERSEDED_CAP = 8;
const supersededSchema = z.strictObject({ digest: z.string().min(1), package: z.string().regex(SUI_OBJECT_ID_PATTERN) });
const checkpointSchema = z.strictObject({
  version: z.number().int().positive(),
  transactions: z.strictObject({
    publish_coin: savedSchema.optional(),
    register_currency: savedSchema.optional(),
    create_launch: savedSchema.optional(),
  }),
  /**
   * `create_launch` bytes this wallet signed or may have signed, then replaced (a routed plan whose
   * quotes expired, or a plan the server rebuilt). A signed wallet-paid transaction never expires
   * and only one launch can consume the ticket, so each stays a candidate until one lands. Older
   * checkpoints have none; a longer list keeps its newest.
   */
  superseded: z.array(supersededSchema).transform((list) => list.slice(-SUPERSEDED_CAP)).optional(),
});
type Saved = z.infer<typeof savedSchema>;
type Checkpoint = z.infer<typeof checkpointSchema>;

/**
 * A Blast wallet's launch paid from other coins: `plan` quotes the step's payments again, held to
 * the plan the person reviewed, and throws that refusal (a `LaunchReviewAgain` when the figures
 * moved). `coins` names a payment coin in a server refusal.
 */
export type LaunchPaymentRouting = Readonly<{
  plan(step: "publish_coin" | "create_launch"): Promise<LaunchPayPlan>;
  coins?: readonly PayCoin[];
}>;

/** One press's routed plans, by step, for the receipt; `probed` once replaced launches were read before a signature. */
type Run = { plans: Partial<Record<LaunchPublishStepKind, LaunchPayPlan>>; probed?: boolean };

/** A replaced `create_launch` that landed on chain after all: the launch it created. */
class SupersededLanded extends Error {
  readonly launchId: string;
  constructor(launchId: string) {
    super("An earlier launch transaction landed.");
    this.launchId = launchId;
    this.name = "SupersededLanded";
  }
}

/**
 * Remembers `saved` as a replaced `create_launch` candidate, unless it is the bytes replacing it or
 * bytes the wallet never signed (they can't land, so they never push a signed one out of the cap).
 */
function supersede(checkpoint: Checkpoint, saved: Saved | undefined, replacement?: string): void {
  if (!saved || saved.digest === replacement || saved.signed === false) return;
  const kept = (checkpoint.superseded ?? []).filter((entry) => entry.digest !== saved.digest);
  checkpoint.superseded = [...kept, { digest: saved.digest, package: saved.package }].slice(-SUPERSEDED_CAP);
}

/**
 * The launch a replaced `create_launch` created, if one landed: each is read, then once more a
 * second later (a submitted transaction can take a moment to reach another node). A read that
 * fails is thrown, never taken as "did not land".
 */
async function landedSuperseded(client: ClientWithCoreApi, checkpoint: Pick<Checkpoint, "superseded"> | undefined, signal?: AbortSignal): Promise<string | null> {
  const list = checkpoint?.superseded ?? [];
  if (list.length === 0) return null;
  const read = async () => {
    const found = await Promise.all(list.map((entry) => findTransaction(client, entry.digest)));
    const index = found.findIndex((result, at) => result?.$kind === "Transaction" && result.Transaction.digest === list[at]!.digest);
    const hit = index < 0 ? undefined : found[index];
    return hit?.$kind === "Transaction" ? readLaunchCreation(hit.Transaction, list[index]!.package).launch.objectId : null;
  };
  const first = await read();
  if (first) return first;
  await pause(1_000, signal);
  return read();
}

/** Whether a saved routed step's quotes have expired. */
const routeExpired = (saved: Pick<Saved, "routeExpiresAtMs"> | undefined, now = Date.now()) =>
  saved?.routeExpiresAtMs !== undefined && now >= saved.routeExpiresAtMs;

export type LaunchPublishInput = Readonly<{
  api: LaunchApiOptions;
  client: ClientWithCoreApi;
  storage: Storage;
  draftId: string;
  version: number;
  creator: string;
  fee: PublishSigner["fee"];
  launchSuiMist?: bigint;
  /** Blast's launch price as the page showed it (`launchFeeOf`); never with `postQuantum`, which has its own. */
  launchFee?: string;
  postQuantum?: LaunchPostQuantumTerms;
  paymentState?: LaunchDraftResponse["payment_state"];
  sign: PublishSigner["sign"];
  /** Set for a Blast wallet whose reviewed launch swaps another coin into the fee or first buy. */
  payment?: LaunchPaymentRouting;
  /** The step now running, for the progress sheet. */
  progress(step: LaunchPublishStepKind): void;
  /** `detail` names both amounts of each swap the step made. */
  onConfirmed?(step: LaunchPublishStepKind, digest: string, detail?: string): void;
  /** The draft as the server recorded its launch. */
  recorded?(draft: LaunchDraftResponse): void;
  /** The server answers `recovery`: a refunded publication comes back as an editable draft. */
  refundsToDraft?: boolean;
  press?: TransactionPress;
}>;

const CANCELLED = "Launching was cancelled in your wallet.";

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
  const run: Run = { plans: {} };
  const { coin, launchpad } = input.postQuantum
    ? await publishWithWorker(input, input.postQuantum)
    : await publishFromWallet(input, checkpoint, run);

  input.api.signal?.throwIfAborted();
  input.progress("register_currency");
  const currency = await registeredOrSigned(input, coin.coin_type, checkpoint.transactions.register_currency, async () => {
    try {
      const registration = await confirmStep(input, checkpoint, run, "register_currency", {
        coin_type: coin.coin_type,
        currency: coin.currency,
      });
      const shared = readCurrencyRegistration(registration, coin.coin_type);
      return { objectId: shared.objectId, initialSharedVersion: String(shared.initialSharedVersion) };
    } catch (error) {
      input.api.signal?.throwIfAborted();
      if (input.press?.signal.aborted) throw error;
      // Registration is permissionless; Blast's worker may have shared the currency first.
      const shared = await findPublishedCurrency(input, coin.coin_type, checkpoint.transactions.register_currency);
      if (!shared) throw error;
      return shared;
    }
  });

  const launchId = await createLaunch(input, checkpoint, run, launchpad, {
    ...coin,
    currency: { object_id: currency.objectId, initial_shared_version: String(currency.initialSharedVersion) },
  });
  return recordConfirmedLaunch(input, launchId);
}

/**
 * Creates the launch, or finds the replaced `create_launch` that already did: one is probed before a
 * replacement is signed (`signAndSubmit`), and again whenever the step fails, so a launch that
 * landed is recorded instead of refused (`not_owned`) or reviewed again.
 */
async function createLaunch(input: LaunchPublishInput, checkpoint: Checkpoint, run: Run, launchpad: string, coin: LaunchPublishCoin): Promise<string> {
  try {
    const created = await confirmStep(input, checkpoint, run, "create_launch", coin);
    return readLaunchCreation(created, launchpad).launch.objectId;
  } catch (error) {
    // The server already recorded which launch this draft became: nothing else is probed.
    if (error instanceof LaunchAlreadyCreated) throw error;
    if (error instanceof SupersededLanded) return error.launchId;
    if (input.api.signal?.aborted || !checkpoint.superseded?.length) throw error;
    // A no in the wallet right after this press read the replaced launches: nothing new to find.
    if (run.probed && error instanceof PublicError && error.code === "wallet_rejected") throw error;
    const landed = await landedSuperseded(input.client, checkpoint, input.api.signal).catch(() => null);
    if (!landed) throw error;
    return landed;
  }
}

type SharedCurrency = Readonly<{ objectId: string; initialSharedVersion: string }>;

/** How long a launch waits for Blast's worker to register the coin before the creator is asked to (#601). */
export const REGISTRATION_WAIT = Object.freeze({ intervalMs: 1_000, attempts: 8 });

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * The coin's shared currency, registered by Blast's worker or by the creator (#601). The worker
 * registers a published coin a few seconds after it lands, and a second registration fails on chain
 * at the creator's cost, so the registry is read again every second for up to `wait.attempts`
 * seconds before `sign` asks the creator to register it. A registration this wallet already saved
 * is resumed at once: its own digest is checked, and nothing new is signed. A registry that can't
 * be read stops the launch with nothing signed. Its unknown state never skips registration, and
 * never asks for a signature.
 */
export async function registeredOrSigned(
  input: Pick<LaunchPublishInput, "api" | "client" | "onConfirmed">,
  coinType: string,
  saved: Saved | undefined,
  sign: () => Promise<SharedCurrency>,
  wait: Readonly<{ intervalMs: number; attempts: number }> = REGISTRATION_WAIT,
): Promise<SharedCurrency> {
  const attempts = saved ? 0 : wait.attempts;
  for (let attempt = 0; ; attempt++) {
    input.api.signal?.throwIfAborted();
    let currency: SharedCurrency | null;
    try {
      currency = await findPublishedCurrency(input, coinType, saved);
    } catch {
      input.api.signal?.throwIfAborted();
      throw new PublicError("Couldn’t check whether your coin is registered yet, so nothing was signed.", { code: "service_unavailable" });
    }
    if (currency) return currency;
    if (attempt >= attempts) return sign();
    await pause(wait.intervalMs, input.api.signal);
  }
}

type RecoveryInput = Pick<LaunchPublishInput, "api" | "creator" | "draftId" | "storage" | "recorded" | "press">;

/** Every launch this browser remembers besides `current`. The one it signed counts too: another device may have replaced it. */
function replacedHere(checkpoint: Pick<Checkpoint, "superseded" | "transactions"> | null | undefined, current?: string): NonNullable<Checkpoint["superseded"]> {
  const signed = checkpoint?.transactions.create_launch;
  const others = signed && signed.digest !== current ? [{ digest: signed.digest, package: signed.package }] : [];
  return [...checkpoint?.superseded ?? [], ...others];
}

/** A saved plan alone cannot prove the wallet paid for a step. */
export async function launchReceipt(
  input: Pick<LaunchPublishInput, "client" | "creator" | "draftId" | "storage" | "version">,
  progress?: LaunchDraftResponse["launch_progress"],
) {
  // A new device can recover the same digests from the account-owned draft.
  if (progress && progress.creator !== input.creator) throw new PublicError("Use the original launching wallet.");
  // The draft read can precede this wallet saving a later step in another tab.
  // Prefer the server's creation digest, then the validated local checkpoint.
  // The local checkpoint is read even then: only it remembers replaced launches that may have landed.
  const localCheckpoint = progress?.create_launch ? readableProgress(input) : loadProgress(input);
  const local = progress?.create_launch ? undefined : localCheckpoint?.transactions;
  const creationStep = progress?.create_launch ?? local?.create_launch;
  let unconfirmed = false;
  const confirmed = async (step?: Pick<Saved, "digest" | "routeExpiresAtMs">) => {
    if (!step) return null;
    let result = await findTransaction(input.client, step.digest);
    if (!result) {
      // A submitted transaction may take a moment to appear on another node.
      await new Promise(resolve => setTimeout(resolve, 1_000));
      result = await findTransaction(input.client, step.digest);
      // Signed bytes can still land, expired quotes or not, until another launch consumes the ticket.
      if (!result) unconfirmed = true;
    }
    return result?.$kind === "Transaction" && result.Transaction.digest === step.digest ? result.Transaction : null;
  };
  const creation = await confirmed(creationStep);
  if (creation && creationStep) {
    return { launchId: readLaunchCreation(creation, creationStep.package).launch.objectId };
  }
  // A replaced `create_launch` that landed after all is the launch: it is recorded, never refused.
  const replaced = await landedSuperseded(input.client, { superseded: replacedHere(localCheckpoint, creationStep?.digest) });
  if (replaced) return { launchId: replaced };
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
  pastStopping(input.press);
  input.api.signal?.throwIfAborted();
  const recorded = await recordLaunchPublished(input.api, input.draftId, launchId);
  if (recorded.status !== "ok") {
    throw new PublicError("Your coin is trading. Its banner and links couldn’t save yet; retry to finish without launching again.", recorded);
  }
  if (recorded.body.published_launch_id !== launchId) {
    throw new PublicError("This draft is recorded as another launch. Reload to see it.", { code: "draft_published" });
  }
  input.recorded?.(recorded.body);
  try {
    input.storage.removeItem(launchProgressKey(input.draftId, input.creator));
  } catch {
    // The launch is recorded; storage cleanup cannot undo it.
  }
  return launchId;
}

async function publishFromWallet(input: LaunchPublishInput, checkpoint: Checkpoint, run: Run) {
  const publication = await confirmStep(input, checkpoint, run, "publish_coin", null);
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
  if (response.status === "refused" && response.code === "price_changed") throw new LaunchPriceChanged(response.error.post_quantum, response.requestId);
  if (response.status === "refused") throw new PublicError(refusalMessage(response.code, response.error), response);
  if (response.status !== "ok") throw new PublicError("Blast couldn’t confirm delivery to your wallet. Try again.", response);
  if ("refunded" in response.body) {
    // A server that answers `recovery` unwinds a refunded publication, so the draft is editable again.
    throw new PublicError(`Publishing failed. Your publishing fee was refunded. ${input.refundsToDraft ? "You can edit and launch again." : "Start a new draft."}`);
  }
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

async function confirmStep(input: LaunchPublishInput, checkpoint: Checkpoint, run: Run, step: LaunchPublishStepKind, coin: LaunchPublishCoin | null): Promise<ConfirmedTransaction> {
  input.api.signal?.throwIfAborted();
  input.progress(step);
  const saved = checkpoint.transactions[step];
  let existing = saved ? await findTransaction(input.client, saved.digest) : null;
  if (saved && !existing && routeExpired(saved)) {
    // Its swap was quoted for 20 s: the step is quoted and built again. Signed bytes can still land,
    // so a replaced launch stays a candidate until one does.
    if (step === "create_launch") supersede(checkpoint, saved);
    delete checkpoint.transactions[step];
    saveProgress(input, checkpoint);
  }
  const result = existing ?? await signAndSubmit(input, checkpoint, run, step, coin).catch(async (error: unknown) => {
    // The submitted step can land while its replacement is being priced.
    if (saved && error instanceof LaunchFundingError) {
      existing = await findTransaction(input.client, saved.digest);
      if (existing) return existing;
    }
    throw error;
  });
  return match(result)
    .with({ $kind: "Transaction" }, ({ Transaction: transaction }) => {
      const routed = run.plans[step];
      input.onConfirmed?.(step, transaction.digest, routed?.routes.length ? routedLines(routed).join(" · ") : undefined);
      return transaction;
    })
    .with({ $kind: "FailedTransaction" }, async () => {
      delete checkpoint.transactions[step];
      saveProgress(input, checkpoint);
      // Bytes from a version the draft moved past, found already failed on
      // chain: that is not news for this attempt, which builds its own step and
      // goes on. A step this attempt signed and lost is the creator's news,
      // carried or not.
      if (existing && saved?.carried) return confirmStep(input, checkpoint, run, step, coin);
      throw new PublicError(`${signLabelText(launchSignLabel(step, ""))} failed on-chain.`);
    })
    .exhaustive();
}

async function signAndSubmit(input: LaunchPublishInput, checkpoint: Checkpoint, run: Run, step: LaunchPublishStepKind, coin: LaunchPublishCoin | null): Promise<TransactionResult> {
  // Stopped between two countdowns: no plan of the next step is asked for.
  if (input.press?.signal.aborted) throw new PublicError(CANCELLED, { code: "wallet_rejected" });
  const { saved: prepared, launchSui } = await prepare(input, run, step, coin, checkpoint);
  input.api.signal?.throwIfAborted();
  const confirmed = await findTransaction(input.client, prepared.digest);
  if (!confirmed && step === "create_launch") {
    // Before a replacement is signed: did a launch this wallet already signed land?
    supersede(checkpoint, checkpoint.transactions.create_launch, prepared.digest);
    saveProgress(input, checkpoint);
    const landed = await landedSuperseded(input.client, checkpoint, input.api.signal);
    run.probed = true;
    if (landed) throw new SupersededLanded(landed);
  }
  // Only now: a step that already landed has been paid for, so its budget says
  // nothing about the wallet that has to cover the next one.
  if (!confirmed && prepared.reservationId === undefined) {
    await assertGasCovered(input.client, input.creator, Transaction.from(fromBase64(prepared.bytes)), step, launchSui ?? input.launchSuiMist);
  }

  checkpoint.transactions[step] = { ...prepared, ...signedMark(checkpoint.transactions[step], prepared.digest, confirmed !== null) };
  saveProgress(input, checkpoint);
  if (confirmed) return confirmed;
  return sendPublishTransaction(input, prepared, {
    cancelled: CANCELLED,
    unconfirmed: "Blast could not confirm this step.",
    fee: "wallet",
    keep: () => {
      checkpoint.transactions[step] = { ...prepared, signed: true };
      saveProgress(input, checkpoint);
    },
    drop: () => {
      delete checkpoint.transactions[step];
      saveProgress(input, checkpoint);
    },
  });
}

/**
 * Whether bytes about to be saved were signed: the same bytes keep what was known of them (a
 * signature can't be taken back), new bytes that haven't landed wait for the wallet unsigned.
 */
function signedMark(previous: Saved | undefined, digest: string, landed: boolean): Pick<Saved, "signed"> {
  if (previous?.digest === digest) return previous.signed === undefined ? {} : { signed: previous.signed };
  return landed ? {} : { signed: false };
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
  if (code === "service_unavailable") {
    return error.reason === "step_saved" ? "This step is taking longer than usual. Resume to go on." : "Blast couldn’t prepare this launch step. Try again.";
  }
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

/**
 * Asks the server for the step's plan. A routed launch quotes its payments right before
 * `publish_coin` (which weighs the wallet in them) and `create_launch` (which swaps them); a quote
 * that expires on the way is quoted once more, silently. `launchSui` is the SUI the routed launch
 * itself spends, for the gas check. Bytes the server hands back again (a plan it already built)
 * keep their own figures and expiry: the new quotes did not build them.
 */
async function prepare(input: LaunchPublishInput, run: Run, step: LaunchPublishStepKind, coin: LaunchPublishCoin | null, checkpoint: Checkpoint): Promise<Readonly<{ saved: Saved; launchSui?: bigint }>> {
  const routing = input.payment && step !== "register_currency" ? input.payment : null;
  const agreed = step === "register_currency" || input.launchFee === undefined ? {} : { launch_fee: input.launchFee };
  const request = (quoted: LaunchPayPlan | null) => requestLaunchStep(input.api, input.draftId, input.version, input.creator, step, coin, input.fee, { ...launchQuoteFields(quoted), ...agreed });
  const { plan, response } = routing ? await quotedRequest(input, routing, step as "publish_coin" | "create_launch", request) : { plan: null, response: await request(null) };
  if (plan && response.status === "refused") {
    const built = response.error.reason === "plan_already_built" ? await alreadyBuiltLanded(input, step, request) : null;
    if (built) {
      delete run.plans[step];
      return { saved: built };
    }
    const routed = routedRefusal(response.code, response.error, plan, routing?.coins, response.requestId);
    if (routed) throw routed;
  }
  const saved = await preparedStep(input, step, response);
  return { saved: withRouteFigures(run, step, plan, saved, checkpoint), ...(plan ? { launchSui: plan.spentSui } : {}) };
}

/** The step asked for with fresh quotes; a quote that expired on the way is quoted once more. */
async function quotedRequest(
  input: LaunchPublishInput, routing: LaunchPaymentRouting, step: "publish_coin" | "create_launch",
  request: (quoted: LaunchPayPlan | null) => ReturnType<typeof requestLaunchStep>,
) {
  let plan = await routing.plan(step);
  let response = await request(plan);
  if (response.status === "refused" && quoteExpired(response.code, response.error)) {
    input.api.signal?.throwIfAborted();
    plan = await routing.plan(step);
    response = await request(plan);
  }
  return { plan, response };
}

/**
 * Records a routed `create_launch`'s figures (for the receipt) and quote expiry only for bytes the
 * new quotes built. Bytes the server handed back again keep what they had: their own expiry, and
 * no figures, since other quotes built them.
 */
function withRouteFigures(run: Run, step: LaunchPublishStepKind, plan: LaunchPayPlan | null, saved: Saved, checkpoint: Checkpoint): Saved {
  const previous = checkpoint.transactions[step];
  const known = new Set([previous?.digest, ...(checkpoint.superseded ?? []).map((entry) => entry.digest)]);
  const fresh = plan !== null && !known.has(saved.digest);
  // Only `create_launch` swaps; `publish_coin`'s quotes only weigh the wallet.
  if (step !== "create_launch") {
    delete run.plans[step];
    return saved;
  }
  if (fresh && plan) {
    run.plans[step] = plan;
    const routeExpiresAtMs = planExpiresAtMs(plan);
    return routeExpiresAtMs === null ? saved : { ...saved, routeExpiresAtMs };
  }
  delete run.plans[step];
  const kept = previous?.digest === saved.digest ? previous.routeExpiresAtMs : undefined;
  return kept === undefined ? saved : { ...saved, routeExpiresAtMs: kept };
}

/**
 * `plan_already_built`: the server built this step without quotes earlier and hands those bytes
 * back when asked without quotes. They count only if they already landed; unsigned, they would pay
 * directly what the creator reviewed as a swap, so the refusal stands.
 */
async function alreadyBuiltLanded(input: LaunchPublishInput, step: LaunchPublishStepKind, request: (quoted: null) => ReturnType<typeof requestLaunchStep>): Promise<Saved | null> {
  input.api.signal?.throwIfAborted();
  const unquoted = await request(null);
  const launchId = unquoted.status === "refused" ? alreadyCreated(unquoted.code, unquoted.error) : null;
  if (launchId) throw new LaunchAlreadyCreated(launchId);
  if (unquoted.status !== "ok") return null;
  const built = await preparedStep(input, step, unquoted).catch((error: unknown) => {
    if (error instanceof LaunchAlreadyCreated) throw error;
    return null;
  });
  if (!built) return null;
  const landed = await findTransaction(input.client, built.digest);
  return landed?.$kind === "Transaction" ? built : null;
}

async function preparedStep(input: LaunchPublishInput, step: LaunchPublishStepKind, response: Awaited<ReturnType<typeof requestLaunchStep>>): Promise<Saved> {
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
      if (code === "price_changed") throw new LaunchPriceChanged(undefined, requestId);
      // The refusal's reason (a sponsor's `gas_cap_exceeded`, say) rides on the code line.
      throw new PublicError(refusalMessage(code, error), { code, requestId, reason: (code === "dry_run_failed" ? dryRunReason(error) : undefined) ?? error.reason });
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

/** The local checkpoint where the server's progress already decides: one that can't be read adds nothing. */
function readableProgress(input: Pick<LaunchPublishInput, "storage" | "creator" | "draftId" | "version">): Checkpoint | undefined {
  try {
    return loadProgress(input);
  } catch {
    return undefined;
  }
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
