import type { ClientWithCoreApi } from "@mysten/sui/client";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import type { SponsorRequest } from "@blast/core/modules/presale/contracts/sponsor-request.ts";
import {
  executedSponsoredSchema,
  sponsoredTransactionSchema,
  type ExecutedSponsored,
  type SponsoredTransaction,
} from "@blast/core/modules/presale/contracts/transaction-responses.ts";
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";

import { callSocialApi, isUnsent, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";
import { readSponsoredBytes } from "#web/lib/sponsored-bytes.ts";
import { isWalletRejection, WalletChangedBytes } from "#web/lib/sui-signing.ts";

/**
 * The browser half of a chain write Blast sponsors: ask the sponsor, verify
 * its bytes, sign, execute, and wait for the server to see the result. Each
 * flow keeps its own record route and its own copy; the steps between live
 * here once.
 *
 * Every caller is sponsored (a Privy embedded wallet, and a wallet session
 * such as Slush, owner ruling 2026-11-20 reversing OA-17): the sponsor answers
 * full bytes; they are signed only when they are exactly the kind, from the
 * sender. A wallet session signs them through `sponsoredWalletSigner`
 * (`lib/sui-signing.ts`), which refuses any bytes the wallet changed. Only a
 * trade past the day's cap is paid by the wallet itself.
 *
 * Two flows run those steps themselves: a trade, whose bytes come whole from
 * the server, and a commit, which registers its intent before it signs. Both
 * use `signExactly`, then `sendSponsored` (a trade past the cap uses
 * `executeOnFullnode`); a trade then waits with `pollSettlement`. A sponsored launchpad action signs with
 * its own signer, then sends with `sendSponsored`; an unsponsored one executes
 * on the fullnode itself. Publishing a coin keeps its own steps in
 * `publish-transaction.ts`, and vesting keeps its own refusal rules.
 */

export type { SponsoredTransaction };

export type ApiRefusal = Exclude<ApiResult<unknown>, { status: "ok" }>;

/** Whether a press may still open a wallet: an `AbortSignal`, or one that also asks the page. */
export type PressSignal = Pick<AbortSignal, "aborted" | "throwIfAborted">;

/**
 * The Blast wallet's signer. Both arms sign only; the flow executes. A signer that loads or reconnects its wallet
 * first asks `press` again right before the wallet opens.
 */
export type TransactionSigner =
  | Readonly<{
    fee: "sponsored";
    address: string;
    /** Signs exactly these bytes with the embedded key; the serialized signature. */
    signTransaction(bytes: Uint8Array, press?: PressSignal): Promise<string>;
  }>
  | Readonly<{
    fee: "wallet";
    address: string;
    /** Signs exactly these bytes in the wallet, and executes nothing. */
    signTransaction(bytes: Uint8Array, press?: PressSignal): Promise<Readonly<{ bytes: string; signature: string }>>;
  }>;

/** The signer every sponsored flow takes: it answers only the signature over the exact bytes. */
export type SponsoredSigner = Extract<TransactionSigner, { fee: "sponsored" }>;

/** Waits between settlement reads while the fullnode does not show a sent transaction yet. */
export const SETTLE_DELAYS_MS = [800, 1_500, 2_500, 4_000] as const;

function sleepFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createMainnetClient(): SuiGrpcClient {
  return new SuiGrpcClient({ network: "mainnet", baseUrl: SUI_MAINNET_GRPC_URL });
}

export function requestSponsorship(options: SocialApiOptions, request: SponsorRequest): Promise<ApiResult<SponsoredTransaction>> {
  return callSocialApi(options, "/api/presale/sponsor", { method: "POST", body: request }, sponsoredTransactionSchema);
}

export function executeSponsored(options: SocialApiOptions, reservationId: string, userSignature: string): Promise<ApiResult<ExecutedSponsored>> {
  return callSocialApi(
    options,
    `/api/presale/sponsor/${encodeURIComponent(reservationId)}/execute`,
    { method: "POST", body: { user_signature: userSignature } },
    executedSponsoredSchema,
  );
}

/** Canonical base64, as the route asks, but no signature: the server can never send with it. */
const NO_SIGNATURE = "AAAA";

/**
 * Whether this reservation ended before anything was submitted with it, so it never will be. One the gas
 * pool may still hold answers `execution_unconfirmed`, which is a no here, like any answer but the refusal.
 */
export async function reservationEndedUnused(options: SocialApiOptions, reservationId: string): Promise<boolean> {
  const answer = await executeSponsored(options, reservationId, NO_SIGNATURE);
  return answer.status === "refused" && answer.code === "reservation_expired";
}

/** Why nothing was signed; `error` is what the build or the signer threw. */
export type Unsigned = Readonly<{ status: "unsigned"; reason: "mismatch" | "rejected" | "sign_failed"; error?: unknown }>;

/** The sponsor refused before submitting: nothing reached Sui. */
type SponsorRefusal = Extract<ApiRefusal, { status: "refused" }>;

/**
 * Submitted, or possibly submitted: `unknown` means it may be on Sui. Only a
 * sponsor answer that executed (`success` or `failure`) carries `digest`.
 * `turnedAway`: every answer to an `unknown` proved that nothing was submitted, so nobody may record it as sent.
 */
type Executed = Readonly<{ status: "executed"; executed: "success" | "failure" | "unknown"; requestId?: string; digest?: string; turnedAway?: true }>;

export type Sent = Executed | Readonly<{ status: "refused"; refusal: SponsorRefusal }>;

/** A signature over exactly the bytes asked for. */
type ExactSignature = Readonly<{ status: "signed"; signature: string }>;

/** Signed bytes, not sent yet: the flow records the digest (or checks a deadline) before `send`. */
export type Signed = Readonly<{ status: "signed"; bytes: Uint8Array; digest: string; send: () => Promise<Sent> }>;

type SponsoredSigning = Readonly<{
  api: SocialApiOptions;
  sponsorship: SponsoredTransaction;
  kind: Uint8Array;
  signer: SponsoredSigner;
  signal?: AbortSignal;
}>;

/** Signs the sponsor's bytes when they are exactly `kind` from the signer; `send` executes them through the sponsor. */
export async function signSponsored({ api, sponsorship, kind, signer, signal }: SponsoredSigning): Promise<Signed | Unsigned> {
  const bytes = readSponsoredBytes(sponsorship.transaction_bytes, kind, signer.address);
  if (bytes === null) {
    return unsigned("mismatch");
  }

  const signed = await signExactly(signer, bytes, signal);
  if (signed.status === "unsigned") {
    return signed;
  }

  return {
    status: "signed",
    bytes,
    digest: TransactionDataBuilder.getDigestFromBytes(bytes),
    send: () => sendSponsored(api, sponsorship.reservation_id, signed.signature),
  };
}

/**
 * Has the signer sign exactly `bytes`. A wallet answers the bytes it signed;
 * when it rebuilt them, nothing may go out.
 */
export async function signExactly(signer: TransactionSigner, bytes: Uint8Array, signal?: PressSignal): Promise<ExactSignature | Unsigned> {
  if (signal?.aborted) {
    return unsigned("rejected");
  }

  let signed: Readonly<{ bytes: string; signature: string }>;
  try {
    if (signer.fee === "sponsored") {
      const signature = await signer.signTransaction(bytes, signal);
      return signal?.aborted ? unsigned("rejected") : { status: "signed", signature };
    }

    signed = await signer.signTransaction(bytes, signal);
  } catch (error) {
    return signal?.aborted ? unsigned("rejected") : declined(error);
  }

  if (signal?.aborted) return unsigned("rejected");
  return signed.bytes === toBase64(bytes) ? { status: "signed", signature: signed.signature } : unsigned("mismatch");
}

/** Waits before sending a signed reservation again after a busy 503: the server or its gas pool had no room. */
export const BUSY_RESEND_DELAYS_MS = [1_000, 2_000] as const;

/**
 * Executes through the sponsor. A refusal before submission (an expired
 * reservation, a refused signature) is final; anything else — a 5xx, a lost
 * reply, `execution_unconfirmed` — may have reached Sui, so it is `unknown`.
 * It stays so when a repeat is refused, `reservation_expired` too: while the
 * server is replaced, it can answer that for a reservation whose first request
 * is still on its way.
 * An executed answer carries the digest the sponsor ran.
 *
 * A busy 503 (the backend or its gas pool had no room, or its answer was lost)
 * is sent again, twice at most, with the same signature: the server submits
 * one reservation at most once, so a repeat either submits it now or answers
 * what the first call did. Any other answer is final here.
 *
 * `api.leave` ends it while nothing has gone out: `refused`. After the first call it ends nothing: a send that stopped
 * between its repeats could not be told from one that is on its way.
 */
function isBusy(answer: ApiResult<unknown>): boolean {
  return answer.status !== "ok" && answer.httpStatus === 503 && (answer.code === "busy" || answer.code === "service_unavailable");
}

/**
 * The backend had no room and never took the call in. `service_unavailable` proves nothing: the website's own relay
 * says it too when the backend's answer was lost or late, and by then the transaction may be on its way.
 */
const hadNoRoom = (answer: ApiResult<unknown>): boolean => isBusy(answer) && answer.status !== "ok" && answer.code === "busy";

/** The answer, when it says that nothing was submitted and nothing will be. */
const refusedUnsent = (answer: ApiResult<unknown>): SponsorRefusal | null =>
  answer.status === "refused" && answer.code !== "execution_unconfirmed" && (answer.httpStatus ?? 500) < 500 ? answer : null;

export async function sendSponsored(api: SocialApiOptions, reservationId: string, signature: string): Promise<Sent> {
  let answer = await executeSponsored(api, reservationId, signature);
  if (answer.status === "refused" && isUnsent(answer)) return { status: "refused", refusal: answer };
  const onItsWay = { ...api, leave: undefined };
  const repeated = isBusy(answer);
  let onlyNoRoom = true;
  for (const delayMs of BUSY_RESEND_DELAYS_MS) {
    if (!isBusy(answer) || api.signal?.aborted) break;
    await sleepFor(delayMs + Math.floor(Math.random() * 500));
    if (api.signal?.aborted) break;
    onlyNoRoom &&= hadNoRoom(answer);
    answer = await executeSponsored(onItsWay, reservationId, signature);
  }
  if (answer.status === "ok") {
    return { status: "executed", executed: answer.body.effects.status === "success" ? "success" : "failure", digest: answer.body.digest };
  }

  const refusal = refusedUnsent(answer);
  if (refusal && !repeated) return { status: "refused", refusal };

  // One answer that proves nothing is enough: the call it belongs to may have been submitted. A refusal after `busy` alone
  // proves it: the server gives none once the reservation was submitted, and its 410 means that the row is `expired`, which
  // no process can submit any more (step 3 in packages/server/src/modules/sponsor/execute.ts). Even so the withdrawal
  // stays unconfirmed. `turnedAway` only keeps back the signed bytes, with which its record would say "submitted" for good,
  // so that a later check can still ask Sui whether it ever ran.
  const turnedAway = onlyNoRoom && (refusal !== null || hadNoRoom(answer));
  return { status: "executed", executed: "unknown", ...(turnedAway && { turnedAway }), ...(answer.requestId ? { requestId: answer.requestId } : {}) };
}

/** Executes signed bytes on the fullnode; a throw may follow a send, so it is `unknown`. */
export async function executeOnFullnode(client: ClientWithCoreApi, bytes: Uint8Array, signature: string): Promise<Executed> {
  try {
    const answer = await client.core.executeTransaction({ transaction: bytes, signatures: [signature] });
    return { status: "executed", executed: answer.$kind === "Transaction" ? "success" : "failure" };
  } catch {
    return { status: "executed", executed: "unknown" };
  }
}

/**
 * Reads a sent transaction's record until it is no longer pending or the
 * waits run out; null when the record cannot be read.
 */
export async function pollSettlement<Settled>(
  read: () => Promise<ApiResult<Settled>>,
  isPending: (settled: Settled) => boolean,
): Promise<Settled | null> {
  for (let attempt = 0; ; attempt += 1) {
    const result = await read();
    if (result.status !== "ok") {
      return null;
    }

    if (!isPending(result.body) || attempt >= SETTLE_DELAYS_MS.length) {
      return result.body;
    }

    await sleepFor(SETTLE_DELAYS_MS[attempt]!);
  }
}

function unsigned(reason: Unsigned["reason"], error?: unknown): Unsigned {
  return error === undefined ? { status: "unsigned", reason } : { status: "unsigned", reason, error };
}

function declined(error: unknown): Unsigned {
  // The error stays, so a flow can tell a wallet that changed the bytes from a sponsor that did.
  if (error instanceof WalletChangedBytes) return unsigned("mismatch", error);
  return unsigned(isWalletRejection(error) ? "rejected" : "sign_failed", error);
}
