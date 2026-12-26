import { beforeTransaction, stoppable, type TransactionPress } from "#web/components/social/transaction-delay.ts";
import { ObjectError, TransactionError, type ClientWithCoreApi, type SuiClientTypes } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";
import { z } from "@blast/core/lib/zod.ts";

import { findCurrencyRegistration } from "#web/components/launchpad/launch/chain-facts.ts";
import type { SocialApiOptions } from "#web/components/social/social-api.ts";
import { executeOnFullnode, executeSponsored } from "#web/components/social/sponsored-transaction.ts";
import { PublicError, publicErrorMessage, splitDiagnostic } from "#web/lib/errors.ts";
import { isWalletRejection } from "#web/lib/sui-signing.ts";

/**
 * The steps a coin's publication repeats for each of its transactions
 * (publish the coin, register its currency, create the presale or the
 * launch). Each transaction is saved before it is broadcast, and a retry
 * finds it by digest, so a closed tab or a lost answer never sends a step
 * twice. Create and launch publishing share them.
 *
 * Who pays a step's gas follows its saved transaction. A sponsor reservation
 * means Blast pays it, as Create's presale steps do (owner ruling
 * 2026-11-20); none means the creator pays, as launching does (owner ruling
 * 2026-12-05), and the browser submits its own signed bytes. Either way these
 * steps do not use `signExactly` and `sendSponsored`: publishing reads a
 * wallet's refusal with `isWalletRejection`, compares the signed bytes itself,
 * and keeps the sponsor's code and reference on its error.
 */

const PUBLISH_TRANSACTION_DETAILS = { effects: true, objectTypes: true } as const;
export type ConfirmedTransaction = SuiClientTypes.Transaction<typeof PUBLISH_TRANSACTION_DETAILS>;
export type TransactionResult = SuiClientTypes.TransactionResult<typeof PUBLISH_TRANSACTION_DETAILS>;

/** The creator's wallet, and who pays its gas. */
export type PublishSigner = Readonly<{
  address: string;
  fee: "sponsored" | "wallet";
  /** Signs `bytes`; answers the bytes it signed with the signature. */
  sign(bytes: Uint8Array): Promise<Readonly<{ bytes: string; signature: string }>>;
}>;

/** A step's transaction as saved before it is signed; `reservationId` is the sponsor's, absent when the creator pays this step's gas. */
export const savedTransactionFields = {
  bytes: z.string().min(1),
  digest: z.string().min(1),
  reservationId: z.string().uuid().optional(),
  /** Carried from a version the draft moved past: read where one failed. */
  carried: z.boolean().optional(),
} as const;

type SavedTransaction = Readonly<{ bytes: string; digest: string; reservationId?: string; carried?: boolean }>;
type SavedProgress = Readonly<{ version: number; transactions: Readonly<Record<string, SavedTransaction | undefined>> }>;

/** The errors for saved progress that cannot be read, and for a draft that changed since. */
type ProgressWords<Progress> = Readonly<{ invalid: string; changed: string; older?: () => Progress }>;
/** The flow's own words, and how it saves or drops the step in its checkpoint. */
type PublishSendOptions = Readonly<{
  /** The error when the wallet refused to sign. */
  cancelled: string;
  /** The error when the send could not be confirmed. */
  unconfirmed: string;
  /** Saves the transaction to the checkpoint once its signature is exact. */
  keep(): void;
  /** Drops it from the checkpoint when its reservation expired. */
  drop(): void;
  /**
   * Who the flow expects to pay this step. A flow that is sponsored by decision
   * refuses a saved step carrying no reservation rather than charging the
   * creator for it: Create's presale publishing is Blast's to pay (owner ruling
   * 2026-11-20), and only launching was moved to the creator (2026-12-05).
   */
  fee: PublishSigner["fee"];
}>;

/** The flow's client, API and signer. */
type PublishSend = Readonly<{
  api: SocialApiOptions;
  client: ClientWithCoreApi;
  sign: PublishSigner["sign"];
  /** Escape stops the publish while a step is being built. */
  press?: TransactionPress;
}>;

/** Reads a draft's saved progress; every saved digest must match its bytes. */
export function readPublishProgress<Progress extends SavedProgress>(
  raw: string,
  schema: z.ZodType<Progress>,
  version: number,
  words: ProgressWords<Progress>,
  /**
   * Steps to carry across a version the draft moved on to, by name. Progress
   * saved for an older version is otherwise refused, because the plans it
   * holds were built for the draft as it was.
   *
   * A carried step is marked `carried` and is only ever looked up on chain: a
   * transaction that landed is the one that counts, whatever version asked for
   * it, and one that did not is replaced by a plan for the draft as it is now.
   * That is what lets a creator who lowered their first buy still record a
   * launch their earlier bytes made.
   */
  carryOver: readonly string[] = [],
): Progress {
  let progress: Progress;
  try {
    progress = schema.parse(JSON.parse(raw));
    for (const saved of Object.values(progress.transactions)) {
      if (saved && TransactionDataBuilder.getDigestFromBytes(fromBase64(saved.bytes)) !== saved.digest) {
        throw new Error("digest");
      }
    }
  } catch {
    throw new PublicError(words.invalid, { code: "publish_progress_invalid" });
  }
  if (progress.version !== version) {
    if (carryOver.length > 0) {
      const carried = Object.fromEntries(carryOver.flatMap((step) => {
        const saved = progress.transactions[step];
        return saved ? [[step, { ...saved, carried: true }] as const] : [];
      }));
      return { ...progress, version, transactions: carried };
    }
    if (progress.version < version && words.older) return words.older();
    throw new PublicError(words.changed);
  }

  return progress;
}

/** The transaction by digest, or null when Sui has not seen it. */
export async function findTransaction(client: ClientWithCoreApi, digest: string): Promise<TransactionResult | null> {
  try {
    return await client.core.getTransaction({ digest, include: PUBLISH_TRANSACTION_DETAILS });
  } catch (error) {
    if (error instanceof TransactionError && error.reason === "notFound") {
      return null;
    }
    throw error;
  }
}

/**
 * Whether a saved transaction this node has not seen can never run: another
 * transaction moved a coin it spends (the creator's SUI, the sponsor's gas).
 * Its own run would have moved everything it holds together, so an owned
 * object still in place shows it did not run. Look the digest up first, and
 * keep it: a node that is behind can miss a coin it has not seen yet.
 */
export async function cannotRun(client: ClientWithCoreApi, saved: SavedTransaction): Promise<boolean> {
  const { inputs, gasData } = TransactionDataBuilder.fromBytes(fromBase64(saved.bytes));
  const held = [...inputs.flatMap((input) => input.Object?.ImmOrOwnedObject ?? input.Object?.Receiving ?? []), ...(gasData.payment ?? [])];
  if (held.length < 2) return false;
  const { objects } = await client.core.getObjects({ objectIds: held.map(({ objectId }) => objectId) });
  // An older version is a node that is behind, not a coin that moved on.
  const moved = objects.some((object, index) => object instanceof Error ? object instanceof ObjectError && object.reason === "notFound" : BigInt(object.version) > BigInt(held[index]!.version));
  const inPlace = objects.some((object, index) => !(object instanceof Error) && object.owner.$kind === "AddressOwner" && object.version === String(held[index]!.version));
  return moved && inPlace;
}

/** Anyone can register the currency. Only the creator’s own successful digest earns a toast. */
export async function findPublishedCurrency(
  input: Readonly<{ client: ClientWithCoreApi; onConfirmed?(step: "register_currency", digest: string): void }>,
  coinType: string,
  saved: SavedTransaction | undefined,
) {
  const currency = await findCurrencyRegistration(input.client, coinType);
  if (currency && saved && input.onConfirmed) {
    // A missing receipt cannot stop publishing once the registry confirms the currency.
    const receipt = await findTransaction(input.client, saved.digest).catch(() => null);
    if (receipt?.$kind === "Transaction" && receipt.Transaction.digest === saved.digest) {
      input.onConfirmed("register_currency", saved.digest);
    }
  }
  return currency;
}

/**
 * How a stopped publish reads. A no in the wallet is a cancel, not an error, so it is our own calm sentence with no
 * code (the code `PublicError` adds to its message is dropped); anything else is a failure with its code.
 */
export function publishStopped(error: unknown, fallback: string, code: string): Readonly<{ message: string; cancelled: boolean }> {
  const cancelled = error instanceof PublicError && error.code === "wallet_rejected";
  return { cancelled, message: cancelled ? splitDiagnostic(error.message).text : publicErrorMessage(error, fallback, code) };
}

/**
 * Signs the saved transaction and, once the wallet signed exactly its bytes,
 * keeps it and sends it: through the sponsor when the step has a reservation,
 * straight to Sui when the creator pays its gas. Then waits for Sui. An
 * expired reservation drops the step, so the next try asks for a fresh one.
 */
export async function sendPublishTransaction(input: PublishSend, prepared: SavedTransaction, options: PublishSendOptions): Promise<TransactionResult> {
  try {
    return await signAndSend(input, prepared, options);
  } finally {
    // The next step is built from here on, also after a registration that someone else made first.
    stoppable(input.press);
  }
}

async function signAndSend(input: PublishSend, prepared: SavedTransaction, options: PublishSendOptions): Promise<TransactionResult> {
  // Before the wallet opens: a sponsored flow must never fall through to the
  // creator's own gas because a saved step lost its reservation.
  if (prepared.reservationId === undefined && options.fee === "sponsored") {
    throw new PublicError("Saved progress uses wallet gas. Keep this draft and contact support.", { code: "publish_progress_invalid" });
  }
  if (!await beforeTransaction("Publish", input.api.signal, input.press)) {
    throw new PublicError(options.cancelled, { code: "wallet_rejected" });
  }
  const signed = await input.sign(fromBase64(prepared.bytes)).catch((error: unknown) => {
    const rejected = isWalletRejection(error);
    throw new PublicError(rejected ? options.cancelled : "Your wallet could not sign. Reconnect it and retry.", { code: rejected ? "wallet_rejected" : "sign_failed" });
  });
  if (signed.bytes !== prepared.bytes) {
    throw new PublicError("The wallet changed the transaction. Nothing was sent.");
  }

  input.api.signal?.throwIfAborted();
  options.keep();

  const reservationId = prepared.reservationId;
  const reconciled = reservationId === undefined
    ? await submitSigned(input, prepared, signed.signature, options)
    : await submitThroughSponsor(input, prepared, reservationId, signed.signature, options);

  return reconciled ?? input.client.core.waitForTransaction({ digest: prepared.digest, include: PUBLISH_TRANSACTION_DETAILS });
}

/**
 * The creator pays this step, so the browser sends its own signed bytes. A
 * send that answered nothing readable is reconciled by digest, never by
 * sending again: these bytes may already be on Sui.
 */
async function submitSigned(input: PublishSend, prepared: SavedTransaction, signature: string, options: PublishSendOptions): Promise<TransactionResult | null> {
  const sent = await executeOnFullnode(input.client, fromBase64(prepared.bytes), signature);
  if (sent.executed !== "unknown") return null;
  const receipt = await findTransaction(input.client, prepared.digest).catch(() => null);
  // Success or failure, a receipt for these exact bytes is the chain's finalized
  // answer, so hand it back instead of reporting "not confirmed". A step the
  // chain refused has to reach the caller's failure handling, as it does when
  // the reply arrives and `waitForTransaction` returns the same refusal.
  const found = receipt?.$kind === "Transaction" ? receipt.Transaction.digest : receipt?.$kind === "FailedTransaction" ? receipt.FailedTransaction.digest : null;
  if (receipt && found === prepared.digest) return receipt;
  input.api.signal?.throwIfAborted();
  throw new PublicError(options.unconfirmed, { code: "execution_unconfirmed" });
}

/** Blast pays this step: the sponsor route owns its deadline, so a page closing cannot cancel a submitted step. */
async function submitThroughSponsor(input: PublishSend, prepared: SavedTransaction, reservationId: string, signature: string, options: PublishSendOptions): Promise<TransactionResult | null> {
  const executed = await executeSponsored({ ...input.api, signal: undefined }, reservationId, signature);
  if (executed.status !== "ok") {
    if (executed.status === "refused" && executed.code === "reservation_expired") {
      options.drop();
    }
    // A server error can be the relay reporting a lost upstream reply after execution.
    const ambiguousReply = executed.status === "error" || executed.code === "execution_unconfirmed" || (executed.httpStatus ?? 0) >= 500;
    if (input.api.signal?.aborted && ambiguousReply) {
      // The next step cannot start, but a lost reply can still have a successful receipt.
      const receipt = await findTransaction(input.client, prepared.digest).catch(() => null);
      if (receipt?.$kind === "Transaction" && receipt.Transaction.digest === prepared.digest) return receipt;
      input.api.signal.throwIfAborted();
    }
    throw new PublicError(options.unconfirmed, executed);
  }
  if (executed.body.digest !== prepared.digest) {
    throw new PublicError("The sponsor returned a different transaction digest. Keep this draft and contact support.");
  }
  return null;
}
