import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { type Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import type { SocialTransfer } from "@blast/core/web/contracts/coins.ts";

import {
  executeOnFullnode,
  pollSettlement,
  requestSponsorship,
  reservationEndedUnused,
  signExactly,
  signSponsored,
  type Sent,
  type SponsoredSigner,
  type Unsigned,
} from "#web/components/social/sponsored-transaction.ts";
import type { ApiResult, SocialApiOptions } from "#web/components/social/social-api.ts";
import { putTransfer } from "./coins-client";
import { duringWithdrawalBroadcast, type SendReservation } from "./withdraw-attempt";
import { USDC_COIN_TYPE, USDC_MIN_WITHDRAW_ATOMS } from "@blast/core/lib/sui/coin-types.ts";
import { gaslessWithdrawal, isShortBalance, withdrawTransaction } from "@blast/core/lib/sui/withdraw-transaction.ts";
import { missingTransaction, wasNeverSent } from "@blast/core/lib/sui/sent-transaction.ts";

/**
 * One withdrawal from the Blast wallet (canonical UI §14.2): record it under
 * the sheet's request id, build the transfer from the wallet's own coins, have
 * it signed and executed, then record its digest so the server settles it.
 *
 * - Native USDC uses Sui's gasless balance transfer, signed and submitted
 *   directly without the gas pool, for a Privy embedded wallet and a wallet
 *   session alike.
 * - Other transfers are sponsored, from a Privy embedded wallet and a wallet
 *   session alike (owner ruling 2026-11-20, reversing OA-17): the kind goes to
 *   the presale sponsor's `withdraw` intent, the returned bytes are checked to
 *   be exactly that kind from that sender, the wallet signs exactly them, and
 *   the sponsor executes them (Blast pays the fee).
 *
 * A retry with the same request id never sends twice once a digest is known:
 * the recorded digest (or the one this sheet already got) is settled instead.
 * Only one that Sui does not have, and that can no longer run, was never sent, and the next press is a new withdrawal.
 */

/** The Blast wallet's signer, on Blast's gas: it signs only, and the flow submits. */
export type WithdrawSigner = SponsoredSigner;

export type WithdrawRequest = Readonly<{
  requestId: string;
  coinType: string;
  atoms: bigint;
  recipient: string;
}>;

export type WithdrawDependencies = Readonly<{
  api: SocialApiOptions;
  /** Ends when the trader leaves the form, its page or its wallet. Nothing goes out after that; a withdrawal already on its way is followed to its end. */
  press?: AbortSignal;
  /** Mainnet, to resolve the wallet's coins while building. */
  client: ClientWithCoreApi;
  signer: WithdrawSigner;
  /** A digest an earlier attempt of this request already got (never sent twice). */
  knownDigest?: string | null;
  /** Until when that digest may be sent, and the gas reserved for it. */
  reservation?: SendReservation;
  /** Called before a send, so a retry settles that digest instead of sending again, also after a reload. `null`: refused, nothing was sent. */
  onDigest?: (digest: string | null, reservation?: SendReservation) => void;
}>;

export type WithdrawResult =
  | Readonly<{ status: "sent"; digest: string; transfer: SocialTransfer | null }>
  /** Submitted or possibly sent; retain its digest so a retry only checks settlement. */
  | Readonly<{ status: "pending"; digest: string; transfer: SocialTransfer | null }>
  /**
   * `cancelled`: the trader said no in the wallet or closed the sheet; nothing was sent, and it is no failure.
   * `neverSent`: an earlier attempt's digest can no longer run, so its receipt goes and the next press is a new withdrawal.
   */
  | Readonly<{ status: "failed"; message: string; digest: string | null; balanceChanged?: true; cancelled?: true; neverSent?: true }>;

/** The user-facing reason for a refused call (OA-13: the design has no failure copy). */
export function refusalMessage(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  if (result.status === "error") {
    return diagnosticMessage("The withdrawal could not reach Blast. Nothing was sent. Try again.", result);
  }

  switch (result.code) {
    case "insufficient_balance":
      return diagnosticMessage("Your balance changed. Check the amount. Nothing was sent.", result);
    case "rate_limited":
    case "budget_exceeded":
      return diagnosticMessage("Too many withdrawals for now. Nothing was sent. Try again later.", result);
    case "pool_unavailable":
    case "deployment_unavailable":
    case "deployment_mismatch":
    case "service_unavailable":
    case "identity_unavailable":
      return diagnosticMessage("Withdrawals are paused for a moment. Nothing was sent. Try again soon.", result);
    case "dry_run_failed":
      return diagnosticMessage("This withdrawal would fail on Sui. Check the amount. Nothing was sent.", result);
    case "invalid_recipient":
      return diagnosticMessage("Send to an address other than your Blast wallet.", result);
    case "blast_wallet_missing":
    case "not_embedded_wallet":
      return diagnosticMessage("Your Blast wallet is not ready. Reload and try again.", result);
    case "transfer_conflict":
      return diagnosticMessage("This withdrawal changed. Close the sheet and start again.", result);
    case "unauthorized":
    case "account_required":
      return diagnosticMessage("Sign in again to withdraw.", result);
    default:
      return diagnosticMessage("The withdrawal did not go through. Nothing was sent.", result);
  }
}

/** How long one withdrawal may take to get ready and signed. A signature after that is dropped. */
const SIGN_WAIT_MS = 120_000;

/** What `step` answers, unless `signal` ends first: a wallet window left open never answers. */
function unlessEnded<Answer>(step: Promise<Answer>, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const end = () => reject(signal.reason);
    if (signal.aborted) end();
    else signal.addEventListener("abort", end, { once: true });
    step.then(resolve, reject).finally(() => signal.removeEventListener("abort", end));
  });
}

/** A node or server that does not answer must not hold the button. */
const LOOK_MS = 5_000;

/** Whether Sui does not have it, by a node's own "not found" past its time. An unreadable node proves nothing. */
async function missingOnSui(client: ClientWithCoreApi, digest: string, sendByMs: number): Promise<boolean> {
  try {
    await client.core.getTransaction({ digest, signal: AbortSignal.timeout(LOOK_MS) });
    return false;
  } catch (error) {
    const missing = missingTransaction(error);
    return missing !== null && wasNeverSent(missing, sendByMs);
  }
}

/**
 * A send that never left the browser (the page closed first) would otherwise look pending for ever.
 * Sui must not have it, no other tab may have sent this request, and its reservation must have ended
 * unused: the gas pool may still hold one that was submitted, and a new withdrawal would pay twice.
 * One without gas has no reservation: past its last epoch the bytes cannot run.
 */
async function neverSent({ api, client, knownDigest, reservation }: WithdrawDependencies, request: WithdrawRequest): Promise<boolean> {
  if (!knownDigest || !reservation || !await missingOnSui(client, knownDigest, reservation.sendByMs)) return false;
  const look = { ...api, signal: AbortSignal.timeout(LOOK_MS) };
  const [recorded, endedUnused] = await Promise.all([
    putTransfer(look, request.requestId, transferRecord(request)),
    reservation.id === null || reservationEndedUnused(look, reservation.id),
  ]);
  return endedUnused && recorded.status === "ok" && recorded.body.status === "pending" && recorded.body.digest === null;
}

function transferRecord({ coinType, atoms, recipient }: WithdrawRequest) {
  return { coin_type: coinType, amount: atoms.toString(), recipient };
}

export async function runWithdraw(deps: WithdrawDependencies, request: WithdrawRequest): Promise<WithdrawResult> {
  const result = await withdraw(deps, request);
  if (result.status !== "pending" || deps.api.signal?.aborted || !await neverSent(deps, request)) return result;
  return { status: "failed", message: NEVER_SENT, digest: null, neverSent: true };
}

async function withdraw(deps: WithdrawDependencies, request: WithdrawRequest): Promise<WithdrawResult> {
  if (deps.api.signal?.aborted) return deps.knownDigest ? settledResult(null, deps.knownDigest) : cancelled();
  if (deps.knownDigest) return askAfter(deps, request, deps.knownDigest);
  const late = AbortSignal.timeout(SIGN_WAIT_MS);
  const left = [deps.api.signal, deps.press].filter((signal) => signal !== undefined);
  const press = AbortSignal.any([late, ...left]);
  const result = await withdrawNow(deps, request, press);
  // Whatever stopped it, nothing was sent, and the trader hears why.
  if (!press.aborted || result.status !== "failed" || result.digest !== null) return result;
  return left.some((signal) => signal.aborted) ? cancelled() : notSent(SIGN_TOO_LATE);
}

/** Settles a withdrawal whose digest is known. It never sends. */
async function askAfter(deps: WithdrawDependencies, request: WithdrawRequest, digest: string): Promise<WithdrawResult> {
  const recorded = await putTransfer(deps.api, request.requestId, { ...transferRecord(request), digest });
  if (recorded.status !== "ok") return { status: "pending", digest, transfer: null };
  const known = recorded.body.digest ?? digest;
  return settledResult(await settle(deps, request, known), known);
}

/** `press`: what stops it while nothing has been sent. */
async function withdrawNow(deps: WithdrawDependencies, request: WithdrawRequest, press: AbortSignal): Promise<WithdrawResult> {
  const recorded = await putTransfer({ ...deps.api, signal: press }, request.requestId, transferRecord(request));
  if (recorded.status !== "ok") return refusedWithdrawal(recorded);

  // Already sent (an earlier attempt, another tab): settle it, never send again.
  const existing = recorded.body.digest;
  if (existing) {
    return settledResult(await settle(deps, request, existing), existing);
  }

  if (request.coinType === USDC_COIN_TYPE && request.atoms < USDC_MIN_WITHDRAW_ATOMS) {
    return notSent(diagnosticMessage("Minimum withdrawal is 0.01 USDC. Nothing was sent.", { code: "insufficient_balance" }));
  }

  const { signer } = deps;
  const transaction = withdrawTransaction(request, signer.address);
  const bounded: SponsoredSigner = { ...signer, signTransaction: (bytes, signal) => unlessEnded(signer.signTransaction(bytes, signal), press) };
  return request.coinType === USDC_COIN_TYPE
    ? sendGasless(deps, request, transaction, bounded, press)
    : sendSponsored(deps, request, transaction, bounded, press);
}

/** Native USDC: the Blast wallet signs Sui's gasless transfer exactly and Blast submits it, no sponsor. */
async function sendGasless(deps: WithdrawDependencies, request: WithdrawRequest, transaction: Transaction, signer: SponsoredSigner, press: AbortSignal): Promise<WithdrawResult> {
  let built: Awaited<ReturnType<typeof gaslessWithdrawal>>;
  try {
    built = await unlessEnded(gaslessWithdrawal(deps.client, transaction), press);
  } catch (error) {
    return preparationFailed(error);
  }

  const { bytes, sendByMs } = built;
  const signed = await signExactly(signer, bytes, press);
  if (signed.status === "unsigned") return unsignedResult(signed);
  if (press.aborted) return cancelled();

  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const sent = await duringWithdrawalBroadcast(() => {
    deps.onDigest?.(digest, sendByMs === null ? undefined : { id: null, sendByMs });
    return executeOnFullnode(deps.client, bytes, signed.signature);
  });
  return settleSent(deps, request, sent, digest, bytes);
}

/** Any other coin, on Blast's gas: the sponsor's `withdraw` intent pays the fee. */
async function sendSponsored(deps: WithdrawDependencies, request: WithdrawRequest, transaction: Transaction, signer: SponsoredSigner, press: AbortSignal): Promise<WithdrawResult> {
  let kind: Uint8Array;
  try {
    kind = await unlessEnded(transaction.build({ client: deps.client, onlyTransactionKind: true }), press);
  } catch (error) {
    return preparationFailed(error);
  }

  const sponsorship = await requestSponsorship({ ...deps.api, signal: press }, { sender: signer.address, transaction_kind_bytes: toBase64(kind), intent: "withdraw" });
  if (sponsorship.status !== "ok") {
    return refusedWithdrawal(sponsorship);
  }

  const signed = await signSponsored({ api: { ...deps.api, leave: press }, sponsorship: sponsorship.body, kind, signer, signal: press });
  if (signed.status === "unsigned") {
    return signed.reason === "mismatch" && signed.error === undefined
      ? notSent(diagnosticMessage("Blast returned a different transaction. Nothing was signed.", { code: "invalid_response" }))
      : unsignedResult(signed);
  }
  if (press.aborted) return cancelled();

  const sent = await duringWithdrawalBroadcast(async () => {
    deps.onDigest?.(signed.digest, { id: sponsorship.body.reservation_id, sendByMs: sponsorship.body.expires_at_ms });
    // A lost or unreadable reply may follow a send. Only a refusal says nothing was sent.
    const answer = await signed.send().catch((): Sent => ({ status: "executed", executed: "unknown" }));
    if (answer.status === "refused") deps.onDigest?.(null);
    return answer;
  });
  if (sent.status === "refused") {
    return refusedWithdrawal(sent.refusal);
  }

  return settleSent(deps, request, sent, signed.digest, signed.bytes);
}

/** After a send: a failure on chain is reported at once; anything else is settled by its digest. */
async function settleSent(deps: WithdrawDependencies, request: WithdrawRequest, sent: Sent, digest: string, signed: Uint8Array): Promise<WithdrawResult> {
  // The bytes prove the digest to the server, which then counts it as sent for good: only what reached Sui for certain is proven so.
  const bytes = sent.status === "executed" && sent.executed === "unknown" ? undefined : signed;
  if (sent.status === "executed" && sent.executed === "failure") {
    await settle(deps, request, digest, bytes);
    return { status: "failed", message: FAILED_ON_SUI, digest };
  }

  return settledResult(await settle(deps, request, digest, bytes), digest);
}

function settle(deps: WithdrawDependencies, request: WithdrawRequest, digest: string, bytes?: Uint8Array): Promise<SocialTransfer | null> {
  if (deps.api.signal?.aborted) return Promise.resolve(null);
  const body = { ...transferRecord(request), digest, ...(bytes ? { transaction_bytes: toBase64(bytes) } : {}) };
  // Without its bytes the server knows it only once Sui shows it, and answers that it cannot say until then.
  const unseen = (answer: ApiResult<unknown>) => bytes === undefined && answer.status === "refused" && answer.code === "service_unavailable";
  return pollSettlement(() => putTransfer(deps.api, request.requestId, body), (transfer) => transfer.status === "submitted", unseen);
}

function settledResult(transfer: SocialTransfer | null, digest: string): WithdrawResult {
  if (transfer?.status === "failed") {
    const message = transfer.failure === "execution_failed" ? FAILED_ON_SUI : diagnosticMessage("That transaction is not this withdrawal.", { code: "execution_failed" });
    return { status: "failed", message, digest };
  }

  return { status: transfer?.status === "confirmed" ? "sent" : "pending", digest, transfer };
}

/** A wallet that did not sign: a no is a cancel; changed bytes or a signing error is a failure in its own words. */
function unsignedResult(unsigned: Unsigned): WithdrawResult {
  switch (unsigned.reason) {
    case "rejected":
      return cancelled();
    case "mismatch":
      return notSent(diagnosticMessage("Your wallet returned a different transaction. Nothing was submitted.", { code: "invalid_response" }));
    case "sign_failed":
      return notSent(publicErrorMessage(unsigned.error, "Your wallet could not sign. Reconnect it and try again. Nothing was sent.", "sign_failed"));
  }
}

function cancelled(): WithdrawResult {
  return { status: "failed", message: CANCELLED, digest: null, cancelled: true };
}

function notSent(message: string, balanceChanged = false): WithdrawResult {
  return { status: "failed", message, digest: null, ...(balanceChanged && { balanceChanged: true }) };
}

function refusedWithdrawal(result: Exclude<ApiResult<unknown>, { status: "ok" }>) {
  return notSent(refusalMessage(result), result.status === "refused" && result.code === "insufficient_balance");
}

function preparationFailed(error: unknown): WithdrawResult {
  if (isShortBalance(error)) {
    return notSent(BALANCE_CHANGED, true);
  }
  return notSent(diagnosticMessage("Could not prepare this withdrawal. Check the amount and try again. Nothing was sent.", { code: "withdraw_build_failed" }));
}

const BALANCE_CHANGED = diagnosticMessage("Your balance changed. Check the amount. Nothing was sent.", { code: "insufficient_balance" });
const NEVER_SENT = "This withdrawal was not sent. Your coins did not move. Press again to send it.";
const SIGN_TOO_LATE = diagnosticMessage("Your wallet took too long to answer. Nothing was sent. Try again.", { code: "sign_failed" });
const CANCELLED = "Withdrawal cancelled. Nothing was sent.";
const FAILED_ON_SUI = diagnosticMessage("The withdrawal failed on Sui. Your coins did not move.", { code: "execution_failed" });
