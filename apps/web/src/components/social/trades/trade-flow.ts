import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { accountSwitchPending } from "../account-selection.ts";
import { diagnosticMessage, publicErrorMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";
import { gasOf } from "#web/lib/sui-signing.ts";
import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress } from "@mysten/sui/utils";

import type { SocialTrade, TradeFeeRequired } from "@blast/core/web/contracts/trades.ts";

import {
  executeOnFullnode,
  pollSettlement,
  sendSponsored,
  signExactly,
  type Sent,
  type TransactionSigner,
  type Unsigned,
} from "#web/components/social/sponsored-transaction.ts";
import type { ApiResult, SocialApiOptions } from "#web/components/social/social-api.ts";
import { tradeBalanceMessage } from "../trade/trade-balance";
import { ANSWER_MS } from "../trade/trade-settlement.ts";
import { inTime, SIGNING_MS, STEP_MS } from "../trade/trade-turns.ts";
import { createTrade, settleTrade, type CreatedTrade } from "./trades-client";

/**
 * One trade (social feed R3-31; FEATURE-MAP-R3 §14.1 and §21.3's
 * `executeTrade`), the browser's half: ask the server to build the trade the
 * quote pinned, check the bytes it returned, have the wallet sign exactly
 * them, execute, then let the server settle it from the chain.
 *
 * - **Blast pays** (an embedded Blast wallet or a wallet session within the
 *   day's cap, owner ruling 2026-11-20): the bytes carry the sponsor's gas;
 *   the wallet signs exactly them and the sponsor executes them
 *   (`POST /api/presale/sponsor/{reservation_id}/execute`, as commits and
 *   withdrawals do).
 * - **The wallet pays** (a wallet past the day's cap that accepted the fee):
 *   the wallet signs and the fullnode executes.
 *
 * Nothing is signed before the server built it, nothing is sent that the
 * wallet did not sign, and the server never holds a key. A retry with the same
 * `idempotencyKey` gets the first trade back and never builds a second one.
 */

export type TradePhase = "preparing" | "signing" | "trading" | "settling";

export type TradeRequest = Readonly<{
  quoteId: string;
  amountIn: string;
  minOut: string;
  /** A UUID v4 per trade the person asked for; resent on a retry of the same trade. */
  idempotencyKey: string;
  /** The most the person agreed to pay from the wallet's SUI for the network fee (`tradeMaxFee` of `fee_required`). */
  maxFeeMist?: string | null;
  /** The input coin's symbol, for the gate's `Not enough ${symbol}`. */
  inSymbol: string;
  inDecimals?: number;
}>;

export type TradeDependencies = Readonly<{
  api: SocialApiOptions;
  /** Mainnet, to execute a trade the wallet pays for. */
  client: ClientWithCoreApi;
  /** Privy's embedded key or Slush: either signs only. */
  signer: TransactionSigner;
  onPhase?: (phase: TradePhase) => void;
  canSubmit?: () => boolean;
  /** The last check before the wallet is asked, and again before it is sent. `NotSent` ends the trade with its words. */
  checkOpen?: () => Promise<void>;
  /** It is signed and goes out now. */
  onSending?: (trade: SocialTrade & Readonly<{ digest: string }>, bytes: Uint8Array) => void;
}>;

export type TradeResult =
  | Readonly<{ status: "traded"; trade: SocialTrade }>
  /** Blast will not pay the fee today: show the most it can cost (`tradeMaxFee`) and run again with it as `maxFeeMist`. */
  | TradeFeeRequired
  /** Nothing filled. `code` lets a surface re-quote on `price_moved` or `quote_expired`. */
  | Readonly<{ status: "failed"; message: string; code: string | null; trade: SocialTrade | null }>
  /** Sent, or it may have been: only the chain can say how it ended. */
  | Readonly<{ status: "pending"; trade: SocialTrade }>;

/** The gate's failure words (§14.1): `Not enough ${symbol}` and `That didn’t go through`. */
export const TRADE_FAILED = "That didn’t go through";
/** The server had no free place for it, through every try. */
const TRADE_BUSY = "Blast is busy right now. Nothing was sent. Try again in a moment.";
const EXPIRED_UNSENT = "The price expired. Nothing was sent. Try again.";
const FEE_NOT_TAKEN = "Your wallet can’t pay the network fee right now. Nothing was sent. Try again in a few minutes.";
export const TRADE_NOT_SIGNED = "You didn’t confirm it. Nothing was sent.";
export const TRADE_BYTES_CHANGED = "Your wallet signed a different transaction. Nothing was sent.";
export const TRADE_BYTES_UNEXPECTED = "Blast returned a different transaction. Nothing was signed.";

function failure(code: string | null, inSymbol: string, trade: SocialTrade | null, diagnostic: ErrorDiagnostic = {}, inDecimals = 9): Extract<TradeResult, { status: "failed" }> {
  let message = code === "busy" ? TRADE_BUSY : TRADE_FAILED;
  if (code === "insufficient_balance") {
    message = trade?.balance_failure
      ? tradeBalanceMessage(trade.balance_failure, inSymbol, inDecimals)
      : "Not enough funds. Check the sell-token balance and native SUI for the network fee.";
  }
  return { status: "failed", message: diagnosticMessage(message, { ...diagnostic, code }), code, trade };
}

function unsignedFailure(unsigned: Unsigned, trade: SocialTrade): TradeResult {
  // A wallet may rebuild what it signs: only the bytes the server built may go out.
  if (unsigned.reason === "mismatch") return { status: "failed", message: diagnosticMessage(TRADE_BYTES_CHANGED, { code: "invalid_response" }), code: null, trade };
  const cancelled = unsigned.reason === "rejected";
  const code = cancelled ? "rejected" : "sign_failed";
  const message = cancelled ? TRADE_NOT_SIGNED : "Your wallet could not sign. Reconnect it and retry. Nothing was sent.";
  return { status: "failed", message: publicErrorMessage(unsigned.error, message, code), code, trade };
}

/** Decode the server's transaction only when its sender and digest match the trade. */
export function readBuiltBytes(encoded: string, trade: Pick<SocialTrade, "digest">, sender: string): Uint8Array | null {
  try {
    const bytes = fromBase64(encoded);
    const data = bcs.TransactionData.parse(bytes).V1;
    return data && normalizeSuiAddress(data.sender) === normalizeSuiAddress(sender) && TransactionDataBuilder.getDigestFromBytes(bytes) === trade.digest ? bytes : null;
  } catch {
    return null;
  }
}

/** The server keeps to `max_fee_mist`. The bytes, which name who pays, say so too: a gas budget above it is asked about, never signed. */
function feeAbove(maxFeeMist: string | null | undefined, sender: string, bytes: Uint8Array): TradeFeeRequired | null {
  const { owner, budget } = gasOf(bytes);
  if (normalizeSuiAddress(owner) !== normalizeSuiAddress(sender) || budget <= BigInt(maxFeeMist ?? 0)) return null;
  // The budget is the fee and a fifth (`walletTradeGasBudget`).
  return { status: "fee_required", feeMist: (budget * 5n / 6n).toString(), requiredMist: budget.toString() };
}

/** Reads the trade until the chain shows it or the waits run out; a read that fails, or is about another trade, keeps the trade last read and waits again. */
async function settled(deps: TradeDependencies, trade: SocialTrade): Promise<SocialTrade> {
  let latest = trade;
  async function read(): Promise<ApiResult<SocialTrade>> {
    const answer = await settleTrade(deps.api, trade.trade_id);
    if (answer.status === "ok" && answer.body.trade_id === trade.trade_id && answer.body.digest === trade.digest) latest = answer.body;
    // A failed read is answered as the trade last read (its status synthesized), so the poll keeps waiting.
    return { status: "ok", body: latest, httpStatus: answer.httpStatus ?? 0 };
  }
  // One that never answers holds the form no longer than the sending itself.
  await inTime(() => pollSettlement(read, isBuilt), ANSWER_MS, noAnswer).catch(() => undefined);
  return latest;
}

function isBuilt(trade: SocialTrade): boolean {
  return trade.status === "built";
}

function ended(trade: SocialTrade, request: TradeRequest, mayHaveSubmitted: boolean): TradeResult {
  if (trade.status === "confirmed") return { status: "traded", trade };
  if (trade.status === "failed") {
    // Only an execution that failed is over. Settlement can expire before indexing, or report price_moved after execution: it may still land, and a second try could buy twice.
    const undecided = mayHaveSubmitted && trade.digest !== null && trade.failure_code !== "execution_failed";
    return undecided ? { status: "pending", trade } : failure(trade.failure_code, request.inSymbol, trade, {}, request.inDecimals);
  }
  return { status: "pending", trade };
}

/** Through the sponsor when Blast pays, else on the fullnode. */
function sendBuiltTrade(deps: TradeDependencies, trade: SocialTrade, bytes: Uint8Array, signature: string): Promise<Sent> {
  return trade.network_fee?.payer === "blast" && trade.reservation_id
    ? sendSponsored({ ...deps.api, withinMs: ANSWER_MS }, trade.reservation_id, signature)
    : executeOnFullnode(deps.client, bytes, signature);
}

function canSend(deps: TradeDependencies): boolean {
  // A direct wallet executes on the fullnode, outside the API's request cancellation.
  return !accountSwitchPending() && !deps.api.signal?.aborted && deps.canSubmit?.() !== false;
}

function changedAccount(trade: SocialTrade | null): TradeResult {
  const code = "wallet_changed";
  return { status: "failed", code, trade, message: diagnosticMessage("Your account changed. Nothing was sent.", { code }) };
}

export async function runTrade(deps: TradeDependencies, request: TradeRequest): Promise<TradeResult> {
  if (!canSend(deps)) return changedAccount(null);
  deps.onPhase?.("preparing");
  const created = await inTime(() => createTrade(deps.api, {
    quote_id: request.quoteId,
    amount_in: request.amountIn,
    min_out: request.minOut,
    idempotency_key: request.idempotencyKey,
    ...(request.maxFeeMist ? { accept_fee: true, max_fee_mist: request.maxFeeMist } : {}),
  }), STEP_MS, noAnswer).catch((): CreatedTrade => ({ status: "error", code: "network_unavailable" }));
  if (created.status === "fee_required") return created;
  if (created.status === "error") return failure(created.code ?? "network_unavailable", request.inSymbol, null, created);
  // A server from before the maximum. It is never asked without one: it could record a trade at a fee nobody agreed to.
  if (request.maxFeeMist && created.status === "refused" && created.code === "invalid_request") {
    return { status: "failed", message: diagnosticMessage(FEE_NOT_TAKEN, { code: "not_sent" }), code: "not_sent", trade: null };
  }
  if (created.status === "refused") return failure(created.code, request.inSymbol, null, created);
  const { trade } = created;
  // A replay of a trade already sent: settle it, never sign it again.
  if (trade.status !== "built" || trade.transaction_bytes === null) return ended(trade.status === "built" ? await settled(deps, trade) : trade, request, !created.fresh);

  return executeBuiltTrade(deps, request, trade, trade.transaction_bytes, created.fresh);
}

const noAnswer = () => new Error("no answer");
const signingMs = ({ expires_at_ms }: SocialTrade) => expires_at_ms === null ? SIGNING_MS : Math.max(0, expires_at_ms - Date.now());

const hasExpired = (trade: SocialTrade) => trade.expires_at_ms !== null && Date.now() >= trade.expires_at_ms;

/** This press sent nothing, and `why` says so. One that is not new may have been sent before: only the chain can say. */
async function notSentHere(deps: TradeDependencies, request: TradeRequest, trade: SocialTrade, fresh: boolean, why: TradeResult): Promise<TradeResult> {
  return fresh ? why : ended(await settled(deps, trade), request, true);
}

function expiredUnsent(trade: SocialTrade): TradeResult {
  return { status: "failed", message: diagnosticMessage(EXPIRED_UNSENT, { code: "quote_expired" }), code: "quote_expired", trade };
}

async function executeBuiltTrade(deps: TradeDependencies, request: TradeRequest, trade: SocialTrade, transactionBytes: string, fresh: boolean): Promise<TradeResult> {
  const unsent = (why: TradeResult) => notSentHere(deps, request, trade, fresh, why);
  const bytes = readBuiltBytes(transactionBytes, trade, deps.signer.address);
  if (bytes === null) return unsent({ status: "failed", message: diagnosticMessage(TRADE_BYTES_UNEXPECTED, { code: "invalid_response" }), code: null, trade });

  const higherFee = feeAbove(request.maxFeeMist, deps.signer.address, bytes);
  if (higherFee) return higherFee;
  if (!canSend(deps)) return unsent(changedAccount(trade));
  if (!await beforeTransaction("Swap", deps.api.signal)) return unsent(unsignedFailure({ status: "unsigned", reason: "rejected" }, trade));
  await deps.checkOpen?.();
  if (!canSend(deps)) return unsent(changedAccount(trade));
  if (hasExpired(trade)) return unsent(expiredUnsent(trade));
  deps.onPhase?.("signing");
  // A wallet left open does not hold the form past the price, and a signature that comes later goes nowhere.
  const signed = await inTime(() => signExactly(deps.signer, bytes), signingMs(trade), noAnswer).catch(() => null);
  if (signed === null) return unsent(expiredUnsent(trade));
  if (signed.status === "unsigned") return unsent(unsignedFailure(signed, trade));
  // Another tab can have sent one while the wallet was open.
  await deps.checkOpen?.();

  // A fresh creation and a signature still held here prove this sale never reached execution.
  if (fresh && hasExpired(trade)) return expiredUnsent(trade);
  if (!canSend(deps)) return unsent(changedAccount(trade));
  deps.onPhase?.("trading");
  if (trade.digest !== null) deps.onSending?.({ ...trade, digest: trade.digest }, bytes);
  // Whatever goes wrong here, or takes too long, it may be on its way.
  return inTime(() => sendSigned(deps, request, trade, { bytes, signature: signed.signature, fresh }), ANSWER_MS, noAnswer).catch(() => ({ status: "pending", trade }));
}

async function sendSigned(deps: TradeDependencies, request: TradeRequest, trade: SocialTrade, { bytes, signature, fresh }: Readonly<{ bytes: Uint8Array; signature: string; fresh: boolean }>): Promise<TradeResult> {
  const sent = await sendBuiltTrade(deps, trade, bytes, signature);
  // A refused execute sent nothing, unless an earlier press did; anything else may have: settle by the digest, which the chain decides.
  if (sent.status === "refused" && fresh) return failure(sent.refusal.code, request.inSymbol, trade, sent.refusal);
  deps.onPhase?.("settling");
  return ended(await settled(deps, trade), request, true);
}
