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
import { whileBusy } from "#web/components/social/while-busy.ts";
import { anyAbort } from "#web/lib/any-abort.ts";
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
 */
type Executed = Readonly<{ status: "executed"; executed: "success" | "failure" | "unknown"; requestId?: string; digest?: string }>;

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

/** How often a signed reservation is sent again after a 503 that doesn't say whether anything was sent. */
const UNAVAILABLE_REPEATS = 2;

const isUnavailable = (answer: ApiResult<unknown>) =>
  answer.status !== "ok" && answer.httpStatus === 503 && answer.code === "service_unavailable";

/** Whether a refusal proves that this call sent nothing: any before submission, a server without room, or a sign-in it could not check. */
const provesUnsent = ({ code, httpStatus = 500 }: SponsorRefusal) =>
  httpStatus < 500 ? code !== "execution_unconfirmed" : httpStatus === 503 && (code === "busy" || code === "identity_unavailable");

/** The refusal, if the call sent nothing: it never left the page, or the server says so. */
function unsentRefusal(answer: ApiResult<unknown>): SponsorRefusal | null {
  if (isUnsent(answer)) return { status: "refused", code: answer.code, retryAfterSeconds: null };
  return answer.status === "refused" && provesUnsent(answer) ? answer : null;
}

/**
 * Executes through the sponsor. A refusal before submission (no free place on
 * the server, an expired reservation, a refused signature) is final: nothing
 * was sent. Anything else — another 5xx, a lost reply,
 * `execution_unconfirmed` — may have reached Sui, so it is `unknown`.
 * An executed answer carries the digest the sponsor ran.
 *
 * A server without room is asked again (`busyWaitsMs`). So is one that
 * answered `service_unavailable`, twice at most and from the same waits, with
 * the same signature: the server submits one reservation at most once, so a
 * repeat either submits it now or answers what the first call did. After one
 * of those a refusal proves nothing: `busy` speaks for its own call only, and
 * `reservation_expired` can be the answer, while the server is replaced, for a
 * reservation whose first request is still on its way. So `onBusy`, whose
 * callers say that nothing was sent, isn't called any more either.
 *
 * `api.withinMs` ends the request that is out by then. It may have arrived, so that is `unknown`.
 *
 * `api.leave` ends it while nothing has gone out, also between two `busy` answers: `refused`. Once an answer was
 * unclear it ends nothing.
 */
export async function sendSponsored(api: SocialApiOptions, reservationId: string, signature: string): Promise<Sent> {
  let unsure = false;
  let repeats = 0;
  const limit = api.withinMs === undefined ? null : anyAbort(api.signal ? [api.signal] : [], api.withinMs);
  const signal = limit ? limit.signal : api.signal;
  const untilMs = api.withinMs === undefined ? undefined : Date.now() + api.withinMs;
  const answer = await whileBusy(async (sameAccount) => {
    const answered = await executeSponsored({ ...api, signal, untilMs, sameAccount, busyWaitsMs: [], leave: unsure ? undefined : api.leave }, reservationId, signature);
    unsure ||= isUnavailable(answered);
    return answered;
  }, {
    signal,
    busyWaitsMs: api.busyWaitsMs,
    withinMs: api.withinMs,
    onBusy: (waitMs) => { if (!unsure) api.onBusy?.(waitMs); },
    onRepeat: api.onRepeat,
    alsoAgain: (answered) => isUnavailable(answered) && ++repeats <= UNAVAILABLE_REPEATS,
  }).finally(() => limit?.release());
  if (answer.status === "ok") {
    return { status: "executed", executed: answer.body.effects.status === "success" ? "success" : "failure", digest: answer.body.digest };
  }

  const refusal = unsure ? null : unsentRefusal(answer);
  if (refusal) return { status: "refused", refusal };

  return { status: "executed", executed: "unknown", ...(answer.requestId ? { requestId: answer.requestId } : {}) };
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
