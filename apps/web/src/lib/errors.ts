import { LEGACY_ERROR_MESSAGES } from "@blast/core/lib/public-error-messages.ts";
import { SOCIAL_ERROR_MESSAGES } from "@blast/core/modules/social/contracts/errors.ts";
import { PRESALE_ERROR_MESSAGES } from "@blast/core/modules/presale/contracts/errors.ts";

export type ErrorDiagnostic = Readonly<{ code?: string | null; requestId?: string; httpStatus?: number | null; retryAfterSeconds?: number | null; reason?: unknown }>;

const LOCAL_MESSAGES: Readonly<Record<string, string>> = {
  balance_unavailable: "Your balance could not be checked. Refresh your wallet and try again.",
  not_sent: "Nothing was sent. Try again.",
  account_unavailable: "Your account is unavailable. Try again.",
  account_switch_failed: "Could not switch accounts. Try again.",
  bridge_amount_invalid: "Enter a positive number like 0.01.",
  bridge_amount_precision: "Use fewer decimal places.",
  bridge_amount_too_large: "Enter a smaller amount.",
  bridge_settlement_failed: "Couldn’t check your last send. Try again.",
  bridge_no_route: "No route for this amount. Try a different amount.",
  bridge_quote_failed: "Could not get a quote. Try again.",
  pnl_scope_unavailable: "PnL is unavailable for this selection.",
  music_playback_failed: "Playback failed. Turn music off and back on to retry.",
  withdrawal_switch_blocked: "Finish your withdrawal before switching accounts.",
  wallet_missing: "Your Blast wallet isn’t ready yet.",
  trade_coin_mismatch: "This coin can’t be bought here. Open its page to trade.",
  invalid_home_hotkey: "Choose an available Home hotkey.",
  invalid_preset_amount: "Enter a positive amount with up to 9 whole digits and 6 decimal places.",
  invalid_swap_slippage: "Enter a valid max slippage percentage.",
  "invalid-manifest": "The launch configuration is invalid. Contact support.",
  "environment-mismatch": "The launch configuration does not match this environment.",
  "fixture-identity-in-production": "The launch configuration could not be verified.",
  "unreleased-deployment": "This launch deployment is not available yet.",
  "abi-mismatch": "The launch contract version does not match the app. Refresh and retry.",
  "sdk-unreleased": "The launch integration is not available yet.",
  "sdk-mismatch": "The launch integration version does not match the contract.",
  "missing-evidence": "This launch deployment could not be verified.",
  "runtime-mismatch": "The launch configuration differs from its chain data.",
  "venue-unrecorded": "This venue is not configured for the launch.",
  "venue-not-routed": "The launch is not routed through this venue.",
  "deployment-rejected": "The launch deployment could not be verified. Try again later.",
  "signer-unavailable": "Your wallet is unavailable. Reconnect it and retry.",
  "wrong-network": "Switch your wallet to the correct network and retry.",
  "fresh-read-unavailable": "Fresh chain data is unavailable. Try again shortly.",
  "object-unavailable": "A required coin or pool could not be read. Refresh and retry.",
  "foreign-lineage": "This coin or pool does not belong to the selected launch.",
  "stale-lifecycle": "The launch changed. Refresh and review the transaction.",
  "stale-route": "The trade route changed. Refresh the quote and retry.",
  "insufficient-balance": "Your balance is too low. Review the amount and network fee.",
  ineligible: "This account is not eligible for this action.",
  "preview-unavailable": "The transaction preview is unavailable. Try again shortly.",
  "simulation-unavailable": "The transaction could not be checked. Try again shortly.",
  "simulation-failed": "The transaction check failed. Review its amount and launch status.",
  "unsupported-route": "This trade route is not supported. Choose another route.",
  "quote-refused": "The quote was refused. Review the amount and retry.",
  "quote-unavailable": "A fresh quote is unavailable. Try again shortly.",
  "runtime-unverified": "The launch service could not be verified. Try again shortly.",
  "not-migrated": "This launch has not migrated yet.",
  "unsupported-venue": "This venue is not supported. Choose another venue.",
  "unsupported-quote": "This quote coin is not supported for this route.",
  "deployment-mismatch": "This pool does not match the launch deployment. Refresh and retry.",
  "route-substitution": "This pool does not match the launch route. Refresh and retry.",
  "unsupported-tier": "This pool tier is not supported. Choose another tier.",
  expired: "The transaction expired before it could complete. Review and try again.",
  quote_expired: "The quote expired. Refresh it and review the transaction again.",
  transaction_record_failed: "The signed transaction could not be recorded. Nothing was submitted.",
  transaction_not_found: "The transaction could not be found. Check its digest before signing again.",
  "evidence-missing": "The transaction completed, but its expected Blast record could not be verified. Check it before signing again.",
  BAD_INPUT: "The supplied input is invalid. Review it and try again.",
  request_failed: "That action could not finish. Try again.",
  request_refused: "That action was refused. Review it and try again.",
  network_unavailable: "Blast could not be reached. Check your connection and try again.",
  authentication_unavailable: "Sign-in could not be checked. Sign in again and retry.",
  request_cancelled: "The request was cancelled.",
  invalid_response: "Something went wrong on our side.",
  page_unavailable: "This page could not load. Try again.",
  publish_failed: "Publishing could not finish.",
  publish_in_progress: "This draft is publishing in another tab. Finish there first.",
  draft_undo_unavailable: "That coin isn’t open for Undo any more.",
  draft_stale: "This draft could not be reloaded. Reload this page, then try again.",
  publish_progress_invalid: "Saved publish progress could not be read. Keep this draft and contact support.",
  wallet_rejected: "You cancelled the wallet request. Nothing was signed.",
  sign_failed: "Your wallet could not sign. Reconnect it and try again.",
  wallet_confirmation_incomplete: "Wallet confirmation didn’t finish. Nothing was sent. Try again.",
  bridge_quote_expired: "That quote expired. Try again.",
  bridge_send_failed: "The bridge could not be sent. Try again.",
  bridge_balance_failed: "Your balance could not load. Try again.",
  bridge_wallet_wrong_chain: "Your wallet is on another network. Switch it and try again.",
  withdraw_build_failed: "The withdrawal could not be prepared. Try again.",
  // Coin names (`contracts/coin-names.ts`): the buying route's refusals and the sheet's own states.
  coin_name_pending: "Your name payment is still confirming. Press Pay again to check; you won’t pay twice.",
  coin_name_settle_unavailable: "Your name payment couldn’t be confirmed yet. Press Pay again to check; you won’t pay twice.",
  coin_name_not_paid: "The name payment didn’t go through. Try again.",
  coin_name_wallet_changed: "Your wallet changed, and nothing was paid. Check it, then try again.",
  coin_name_wallet_missing: "Your Blast wallet is getting ready. Try again.",
  coin_name_name_taken: "This name is taken.",
  coin_name_too_many_holds: "Too many unfinished tries. Wait 10 minutes.",
  coin_name_unknown_coin: "This coin can’t have a name yet.",
  coin_name_closed: "Names aren’t on sale right now.",
  coin_name_cannot_pay: "Not enough SUI in your Blast wallet.",
  coin_name_invalid: "Use lowercase letters and numbers, up to 20.",
  coin_name_not_ticker: "The name has to start with the coin’s ticker.",
  coin_name_reserved: "That name is reserved.",
  coin_name_blocked: "That name isn’t allowed.",
  coin_name_coin_busy: "Too many unpaid tries on this coin. Try again in an hour.",
  coin_name_payment_pending: "Your last name payment is still confirming. Try again in a minute; you won’t pay twice.",
  coin_name_paid_name_taken: "You paid, but someone took the name first. We’ll refund you.",
  wallet_creation_failed: "Your wallet address isn’t ready. Try again.",
  wallet_address_pending: "Your wallet address isn’t ready. Try again.",
  wallet_address_slow: "Your wallet is still loading. Try again or reload.",
  coin_name_price_changed: "The price of a name changed. Check it and press Pay again.",
  coin_name_earlier_paid: "Your earlier name payment went through. Press Pay to buy this one.",
  // Boosts (`contracts/promotions.ts`): the buying route's refusals and the form's own states.
  promotion_pending: "Your boost payment is still confirming. Press Pay again to check; you won’t pay twice.",
  promotion_settle_unavailable: "Your boost payment couldn’t be confirmed yet. Press Pay again to check; you won’t pay twice.",
  promotion_not_paid: "The boost payment didn’t go through. Try again.",
  promotion_wallet_changed: "Your wallet changed, and nothing was paid. Check it, then try again.",
  promotion_wallet_missing: "Your Blast wallet is getting ready. Try again.",
  promotion_price_changed: "The price of a boost changed. Check it and press Pay again.",
  promotion_changed: "This coin was just boosted. Press Pay again to add your time after it.",
  promotion_no_spot: "All boost spots are taken. Try again later.",
  promotion_already_promoted: "This coin is boosted for the next day already, or someone is paying now. Try again later.",
  promotion_unknown_coin: "This coin can’t be boosted yet.",
  promotion_coin_not_eligible: "This coin can’t be boosted. It needs a $1,000 market cap and a clean name.",
  promotion_closed: "Boosts aren’t on sale right now.",
  promotion_cannot_pay: "Not enough SUI in your Blast wallet.",
  execution_failed: "The transaction failed on Sui. Its changes were reverted; network fees may have been spent.",
  price_moved: "The price moved beyond your quote. Refresh the quote and retry.",
  no_pool: "No market found.",
  pool_unavailable: "The trade pool is temporarily unavailable. Refresh and retry.",
  claim_unreachable: "The claim could not reach Blast. Try again.",
  claim_pending: "Your claim is awaiting confirmation. Check its transaction before claiming again.",
  claim_unsupported: "This claim is not supported.",
  already_claimed: "This position has already been claimed.",
  claim_not_open: "Claiming is not open yet.",
  rejected: "You cancelled the wallet request.",
  mismatch: "The transaction changed. Nothing was signed.",
  ADMISSION_UNAVAILABLE: "Blast access is temporarily unavailable. Try again shortly.",
  ACCESS_DENIED: "This action is not permitted. Sign in with the correct account.",
  SHARE_REQUEST_INVALID: "This share request is invalid. Review it and try again.",
  SHARE_NOT_FOUND: "This share is no longer available.",
  SHARE_UNAVAILABLE: "Sharing is temporarily unavailable. Try again shortly.",
};

const PUBLIC_MESSAGES: Readonly<Record<string, string>> = { ...LEGACY_ERROR_MESSAGES, ...PRESALE_ERROR_MESSAGES, ...SOCIAL_ERROR_MESSAGES, ...LOCAL_MESSAGES };

export function publicErrorCopy(code: unknown, fallback = "That action could not finish. Try again."): string {
  return typeof code === "string" && Object.hasOwn(PUBLIC_MESSAGES, code) ? PUBLIC_MESSAGES[code]! : fallback;
}

export function safeErrorCode(code: unknown, fallback = "request_failed"): string {
  return typeof code === "string" && (Object.hasOwn(PUBLIC_MESSAGES, code) || /^http_[45][0-9]{2}$/.test(code)) ? code : fallback;
}

export function responseDiagnostic(response: Response): Readonly<{ httpStatus: number; requestId?: string; retryAfterSeconds?: number }> {
  const requestId = response.headers.get("x-request-id");
  const retry = Number(response.headers.get("retry-after"));
  return { httpStatus: response.status, ...(requestId && /^[a-zA-Z0-9_-]{1,128}$/.test(requestId) ? { requestId } : {}), ...(Number.isSafeInteger(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}) };
}

/** Published refusal reasons safe to show beside their code: a budget's, a sponsor dry run's, and a launch paid from another coin's. */
const PUBLIC_REASONS: ReadonlySet<string> = new Set([
  "daily_limit", "open_reservations", "gas_cap_exceeded", "external_abort",
  "blast_wallet_only", "one_quote_for_sui", "nothing_to_pay", "quote_invalid", "quote_not_yours", "quote_expired",
  "quote_fee_changed", "quote_coin", "quote_short", "plan_already_built", "wallet_fee_needs_digest", "not_owned",
]);
/** A dry run's Move abort, `module::function::code`: identifiers and a number only. */
const MOVE_ABORT_REASON = /^\w{1,64}::\w{1,64}::\d{1,20}$/;

/** Only fixed application copy belongs in message; server/wallet text never does. */
export function diagnosticMessage(message: string, diagnostic: ErrorDiagnostic = {}): string {
  const code = safeErrorCode(diagnostic.code, diagnostic.httpStatus && diagnostic.httpStatus >= 500 ? "service_unavailable" : "request_failed");
  const reference = diagnostic.requestId && /^[a-zA-Z0-9_-]{1,128}$/.test(diagnostic.requestId) ? ` Reference: ${diagnostic.requestId}.` : "";
  const reason = typeof diagnostic.reason === "string" && (PUBLIC_REASONS.has(diagnostic.reason) || MOVE_ABORT_REASON.test(diagnostic.reason)) ? `/${diagnostic.reason}` : "";
  return `${message} Code: ${code}${reason}.${reference}`;
}

/** Outcomes the sentence already says in full. Their code tells nobody more, unless it comes with a server's reference. */
const SAID_IN_FULL = /^Code: (?:rejected|wallet_rejected|request_cancelled|execution_unconfirmed|insufficient[_-]balance)\.$/;
const DIAGNOSTIC = / Code: [\w/:-]+\.(?: Reference: [\w-]+\.)?/g;

/** Keep recovery details that can follow a diagnostic, including a pending withdrawal's digest. */
export function withoutDiagnostic(message: string): string {
  return message.replace(DIAGNOSTIC, "");
}

/**
 * A diagnostic message split for display: the plain sentence, and the "Code: …" tail
 * that stays in the page for support, off screen (docs/errors.md). Detail is null when the message carries no code, or one that repeats the sentence.
 */
export function splitDiagnostic(message: string): Readonly<{ text: string; detail: string | null }> {
  const at = message.search(DIAGNOSTIC);
  if (at < 0) return { text: message, detail: null };
  const detail = message.slice(at + 1);
  return { text: message.slice(0, at), detail: SAID_IN_FULL.test(detail) ? null : detail };
}

/** Marks fixed local text as safe to show after an async flow throws. */
export class PublicError extends Error {
  readonly code: string;
  readonly requestId?: string;
  readonly httpStatus: number | null;
  readonly retryAfterSeconds: number | null;
  constructor(message: string, diagnostic: ErrorDiagnostic = {}) {
    super(diagnosticMessage(message, diagnostic));
    this.name = "PublicError";
    this.code = safeErrorCode(diagnostic.code, diagnostic.httpStatus && diagnostic.httpStatus >= 500 ? "service_unavailable" : "request_failed");
    this.requestId = diagnostic.requestId;
    this.httpStatus = diagnostic.httpStatus ?? null;
    this.retryAfterSeconds = diagnostic.retryAfterSeconds ?? null;
  }
}

export function publicErrorMessage(error: unknown, fallback = "That action could not finish. Try again.", code = "request_failed"): string {
  return error instanceof PublicError ? error.message : diagnosticMessage(fallback, { code });
}

export function responseError(payload: unknown, response: Response, fallback = "That action could not finish. Try again."): PublicError {
  const body = payload && typeof payload === "object" ? payload as { error?: unknown; code?: unknown } : null;
  const error = body?.error && typeof body.error === "object" ? body.error as { code?: unknown } : null;
  const code = safeErrorCode(error?.code ?? body?.code, response.ok ? "invalid_response" : response.status >= 500 ? "service_unavailable" : `http_${response.status}`);
  const httpMessages: Readonly<Record<number, string>> = { 401: "Sign in again and retry this action.", 403: "This action is not permitted for your account.", 404: "This item could not be found. Refresh and retry.", 405: "This action is not supported. Refresh and retry.", 413: "This upload is too large. Use a smaller file.", 429: "Too many requests. Wait a moment and retry." };
  const message = PUBLIC_MESSAGES[code] ?? httpMessages[response.status] ?? fallback;
  return new PublicError(message, { ...responseDiagnostic(response), code });
}
