import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import {
  commitOffLine,
  type CommitBlocker,
  type SocialCommitAllowlist,
  type SocialCommitPayCoin,
} from "@blast/core/web/contracts/commit.ts";
import type { SocialIntentWhyResult } from "@blast/core/web/contracts/intents.ts";

import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { readSponsoredBytes } from "#web/lib/sponsored-bytes.ts";
import { couldRepeat, dropOpenTrade, keepOpenTrade, lookAtTrade, type Place } from "#web/components/launchpad/trade/open-trade.ts";
import { boundsOf, readOpenTrade } from "#web/components/social/trade/sent-trade-check.ts";
import type { TradeSettlement } from "#web/components/social/trade/trade-kit.ts";
import { followTrade, lastMayLand, LOST_ANSWER_MS, readTradeSettlement } from "#web/components/social/trade/trade-settlement.ts";
import {
  createMainnetClient,
  requestSponsorship,
  sendSponsored,
  signExactly,
  type Sent,
  type SponsoredSigner,
  type TransactionSigner,
  type Unsigned,
} from "#web/components/social/sponsored-transaction.ts";
import type { ApiResult, SocialApiOptions } from "#web/components/social/social-api.ts";
import { registerIntentWithin, requestCommitBuild, type IntentRequest } from "./commit-client";

/**
 * One blast (FEATURE-MAP §4's "Done", R3's shared `commitTo`): have the
 * server build the commit, get the digest, register the intent, sign,
 * execute.
 *
 * **The server builds; the browser signs.** The commit is built against the
 * presale deployment (`PRESALE_DEPLOYMENT_MANIFEST`), a server environment
 * variable no browser bundle carries, so the browser asks
 * `POST /api/social/me/commits` for it — the SDK's commit for the Blast
 * wallet, as a transaction kind with the wallet's own coins — exactly as the
 * claim asks its route (R3-63). Nothing in the browser reads the deployment.
 *
 * The order is T-024's, and it is the whole point of the ticket: the social
 * layer learns the digest, the why and the post it came through **while the
 * transaction is still in the browser's hands**, so the worker can credit the
 * post the moment the indexer sees it. Registration is bounded at
 * `INTENT_REGISTER_TIMEOUT_MS` and **can never stop the commit** (AC-096):
 * a slow, broken or refusing social layer costs an attribution, never money.
 *
 * - **Sponsored** (a Privy embedded wallet or a wallet session, owner ruling
 *   2026-11-20 reversing OA-17, so Blast pays the fee): the server's
 *   transaction *kind* goes to the sponsor (a swap-and-commit comes back
 *   already sponsored by the commit route), the sponsored bytes are checked
 *   to be exactly that kind from that sender, the digest is taken from those
 *   bytes, then register, sign (a wallet must sign exactly them), execute
 *   through the sponsor.
 *
 * The flow runs the shared pipeline's steps (`signExactly`, then
 * `sendSponsored`) itself rather than `signSponsored`: a commit registers
 * before it is signed.
 *
 * Nothing is built, sponsored or signed before this runs, and this runs only
 * from the primary button's own press (AC-092).
 */

/**
 * A Blast wallet signer, either arm. A commit takes only the sponsored one
 * (`CommitDependencies.signer`); the wallet-pays arm is a trade's past the
 * day's cap (`walletCommitSigner`).
 */
export type CommitSigner = TransactionSigner;

/** `waiting`: many people are buying, nothing was sent, and it is tried again. `checking`: it was sent and the answer got lost, so Sui is asked how it ended. */
export type CommitPhase = "preparing" | "signing" | "waiting" | "executing" | "checking";

/** A presale opens for everyone at once, so its buy stands in line for about half a minute at each step. The gas it holds waits 110 seconds. */
const RUSH_WAITS_MS = [1_000, 2_000, 3_000, 4_000, 5_000, 5_000, 5_000] as const;

export type CommitRequest = Readonly<{
  presaleId: string;
  /**
   * What to commit, for the server to build (`POST /api/social/me/commits`):
   * the coin it is paid in, the commitment in the sale's quote-coin atoms
   * and, for an allowlisted sale, the Blast wallet's leaf.
   */
  order: Readonly<{ payWith: SocialCommitPayCoin; amount: string; allowlist?: SocialCommitAllowlist | null; swapQuoteId?: string }>;
  /** The feed item the viewer acted through, when there is one. */
  sourceEntryId?: string | null;
  /** The checkout why, already trimmed; empty or null means none. */
  why?: string | null;
  /**
   * The commitment's dollar value at submission, for the account's
   * transaction log (R3-27), which the registration writes. Its coin and
   * atoms are the built commit's own.
   */
  usdValue?: string | null;
  /** The open buys of this sale the trader was asked about (`repeat`): their yes was for this buy alone. */
  beside?: readonly string[];
}>;

export type CommitDependencies = Readonly<{
  api: SocialApiOptions;
  /** On Blast's gas: a wallet session comes through `sponsoredWalletSigner`. */
  signer: SponsoredSigner;
  /** Why blasting is off. A non-empty list refuses before anything is built. */
  blockers?: readonly CommitBlocker[];
  /** Reported as the flow moves, so the button can say what is happening. */
  onPhase?: (phase: CommitPhase) => void;
  /** Called with the digest the moment it exists, before the intent and the execute. */
  onDigest?: (digest: string) => void;
  /** Mainnet, asked only about a buy whose end nobody told. */
  client?: () => ClientWithCoreApi;
}>;

export type CommitResult =
  | Readonly<{ status: "sent"; digest: string; amount: string; why: SocialIntentWhyResult | null; registered: boolean }>
  | Readonly<{ status: "pending"; digest: string; message: string }>
  | Readonly<{ status: "blocked"; reasons: readonly CommitBlocker[] }>
  /** Nothing was sent: these earlier buys may still go through, so this one could be the second. */
  | Readonly<{ status: "repeat"; open: readonly string[] }>
  /** `cancelled`: the trader said no in the wallet; nothing was sent, and it is no failure. */
  | Readonly<{ status: "refused"; message: string; cancelled?: true }>
  | Readonly<{ status: "failed"; message: string; digest: string | null; code?: "insufficient_balance" }>;

/** The Blast wallet the commit would come from is not the one signing (or not there yet). */
export const COMMIT_WALLET_NOT_READY = "Your Blast wallet is not ready. Reload and try again.";

/** The trader's own clock, at the first whole minute a next try can go. */
function retryMoment(afterSeconds: number | null): string {
  if (afterSeconds === null) return "in a few minutes";
  const minute = Math.ceil((Date.now() + afterSeconds * 1_000) / 60_000) * 60_000;
  return `at ${new Date(minute).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

/**
 * The user-facing reason for a refused call. Every line says what happened to
 * the money, because that is the only thing the reader needs: the reference's
 * own `commitErrorText` words where it has them, and the withdraw sheet's
 * house style (OA-13) where it does not.
 */
export function commitRefusalMessage(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  if (result.status === "error") return diagnosticMessage("Your buy could not reach Blast. Nothing was sent. Try again.", result);
  switch (result.code) {
    case "busy":
      return diagnosticMessage("Too many people are buying right now. Nothing was sent. Try again in a moment.", result);
    case "rate_limited":
    case "budget_exceeded":
      return diagnosticMessage("Too many buys for now. Nothing was sent. Try again later.", result);
    case "pool_unavailable":
    case "deployment_unavailable":
    case "deployment_mismatch":
    case "service_unavailable":
    case "identity_unavailable":
      return diagnosticMessage("Buying is paused for a moment. Nothing was sent. Try again soon.", result);
    case "dry_run_failed":
      return diagnosticMessage("This buy would fail on Sui. Check the amount. Nothing was sent.", result);
    case "not_eligible":
      return diagnosticMessage("You’re not on this sale’s allowlist. Nothing was sent.", result);
    case "payment_pending":
      return diagnosticMessage(`Your last buy is not confirmed yet. Try again ${retryMoment(result.retryAfterSeconds)}.`, result);
    case "blast_wallet_missing":
    case "not_embedded_wallet":
      return diagnosticMessage(COMMIT_WALLET_NOT_READY, result);
    case "unauthorized":
    case "account_required":
      return diagnosticMessage("Sign in again to buy.", result);
    default:
      return diagnosticMessage("That didn’t go through. Nothing was sent.", result);
  }
}

/** The coins the commit counts on are not there (any more): the server's build could not cover it. */
export const COMMIT_BALANCE_CHANGED = "Your balance changed. Check the amount. Nothing was sent.";
export const COMMIT_SALE_NOT_ON_SUI = "This sale is not open on Sui. Nothing was sent.";
/** The deployment's node did not answer while the commit was being built. */
export const COMMIT_SUI_UNREACHABLE = "Sui could not be reached. Nothing was sent.";

/**
 * The words for a build the route refused (`POST /api/social/me/commits`).
 * Its own refusals keep the sentences the browser said when it built the
 * commit itself — the balance, a sale not on Sui, Sui unreachable — and
 * blasting off says the dialog's own line (`commitOffLine`), so a server
 * with no deployment is a named refusal on screen, never a crash. Every other
 * answer is `commitRefusalMessage`'s.
 *
 * `commit_unavailable` names its blockers in its body, which the session
 * helper does not pass on. A paid-in-another-coin commit that the route cannot
 * route or sponsor answers `swap_unavailable`; otherwise it is the deployment.
 */
export function commitBuildRefusalMessage(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  if (result.status === "refused") {
    switch (result.code) {
      case "commit_unavailable":
        if (result.reasons?.includes("swap_unavailable")) return diagnosticMessage(commitOffLine(["swap_unavailable"]), result);
        return diagnosticMessage(commitOffLine(["presale_not_deployed"]), result);
      case "insufficient_balance":
        return diagnosticMessage(COMMIT_BALANCE_CHANGED, result);
      case "not_found":
        return diagnosticMessage(COMMIT_SALE_NOT_ON_SUI, result);
      case "service_unavailable":
        return diagnosticMessage(COMMIT_SUI_UNREACHABLE, result);
    }
  }
  return commitRefusalMessage(result);
}

export const COMMIT_SIGNATURE_REFUSED = "You didn’t confirm it. Nothing was sent.";
export const COMMIT_BYTES_CHANGED = "Blast returned a different transaction. Nothing was signed.";
export const COMMIT_WALLET_BYTES_CHANGED = "Your wallet signed a different transaction. Nothing was sent.";

function buildFailure(built: Exclude<ApiResult<unknown>, { status: "ok" }>): CommitResult {
  const code = built.status === "refused" && built.code === "insufficient_balance" ? built.code : undefined;
  return { status: "failed", message: commitBuildRefusalMessage(built), digest: null, ...(code && { code }) };
}

/** How a buy that was sent ended. One whose answer got lost is looked for on Sui itself, so nobody pays twice for one that landed. */
async function settledBuy({ api, onPhase, client = createMainnetClient }: CommitDependencies, digest: string, executed: "success" | "failure" | "unknown"): Promise<TradeSettlement> {
  if (executed !== "unknown") return executed === "success" ? "confirmed" : "failed";
  onPhase?.("checking");
  const sui = client();
  return followTrade(() => readTradeSettlement(sui, digest), () => !api.signal?.aborted, LOST_ANSWER_MS);
}

/** An earlier buy landed after its form had given up on it. The trader hears of it before they buy more. */
export const COMMIT_LAST_LANDED = "Your last buy went through. Nothing new was sent. Press again to buy more.";

/** The last buy of the sale that a tab of this browser sent. It stays after that buy ended, so a press sees that one came and went meanwhile. */
const lastBuyKey = ({ coin, address }: Place) => `blast:last-buy:v1:${normalizeSuiAddress(address)}:${coin}`;
const lastBuy = (place: Place) => readBrowserStorage("local", lastBuyKey(place));

/**
 * What a press has to ask about. `seen`: the sale's buys that may still go through, from any tab, and that the trader
 * wasn't asked about (`beside`). One that was seen stays: another tab forgets it once it knows the end, and only that
 * tab tells the trader. `last`: the sale's last buy when the press began.
 */
type OtherBuys = Readonly<{ place: Place; beside: readonly string[] | undefined; seen: Set<string>; last: string | null }>;

function otherBuys(place: Place, beside: readonly string[] | undefined): OtherBuys {
  // Before the list: a buy that another tab sends in between is then in one of them.
  const last = lastBuy(place);
  return { place, beside, seen: new Set(couldRepeat(place, "buy", beside).map(({ digest }) => digest)), last };
}

/** Stops a buy that could be the second one. */
function stopForOtherBuys({ place, beside, seen, last }: OtherBuys): CommitResult | null {
  for (const { digest } of couldRepeat(place, "buy", beside)) seen.add(digest);
  const latest = lastBuy(place);
  if (latest !== null && latest !== last) seen.add(latest);
  if (seen.size === 0) return null;
  return { status: "repeat", open: [...new Set([...seen, ...couldRepeat(place, "buy").map(({ digest }) => digest)])] };
}

/** Runs `step` while no other tab does one for this sale and wallet. A browser without locks runs it all the same, not `alone`. */
async function asOneStep<Answer>(place: Place, step: (alone: boolean) => Answer): Promise<Answer> {
  let done: Readonly<{ answer: Answer }> | null = null;
  const once = (alone: boolean) => {
    const answer = step(alone);
    done = { answer };
    return done;
  };
  try {
    return (await navigator.locks.request(lastBuyKey(place), () => once(true))).answer;
  } catch {
    return (done ?? once(false)).answer;
  }
}

/** The last check and the record of the buy that is sent next: of two tabs that get here together the second one finds the first. */
const claimBuy = (others: OtherBuys, digest: string, bytes: Uint8Array) => asOneStep(others.place, (alone) => {
  const { place } = others;
  const stopped = stopForOtherBuys(others);
  const before = alone ? lastBuy(place) : undefined;
  if (!stopped) {
    keepOpenTrade(place, { digest, side: "buy", sponsored: true, ...boundsOf(bytes) });
    writeBrowserStorage("local", lastBuyKey(place), digest);
  }
  return { stopped, before };
});

/**
 * A buy that was turned away or failed moved no coins, so no other press has to ask about it. `before`: the last buy
 * until then. Without a lock it stays the last one, because putting `before` back could erase a buy that another tab
 * sends in the same moment: a press then asks once too often, never once too little.
 */
const unclaimBuy = (place: Place, digest: string, before: string | null | undefined) => asOneStep(place, (alone) => {
  dropOpenTrade(place, digest, "failed");
  if (!alone || before === undefined || lastBuy(place) !== digest) return;
  if (before === null) removeBrowserStorage("local", lastBuyKey(place));
  else writeBrowserStorage("local", lastBuyKey(place), before);
});

/** Stops for the other buys once Sui was asked how they ended, also ones from before a reload. */
async function lookAtOtherBuys({ client = createMainnetClient, onPhase }: CommitDependencies, others: OtherBuys): Promise<CommitResult | null> {
  const { place, beside, seen } = others;
  const open = couldRepeat(place, "buy", beside);
  if (open.length === 0) return stopForOtherBuys(others);
  // They stay so while Sui is asked: another tab can end and forget one meanwhile.
  for (const { digest } of open) seen.add(digest);
  onPhase?.("checking");
  const sui = client();
  const ends = await Promise.all(open.map(async (trade) => {
    const end = await lookAtTrade(() => readOpenTrade(sui, trade), trade).catch(() => "pending" as const);
    if (end === "pending") return end;
    dropOpenTrade(place, trade.digest, end);
    seen.delete(trade.digest);
    return end;
  }));
  return ends.includes("confirmed") ? { status: "failed", message: COMMIT_LAST_LANDED, digest: null } : stopForOtherBuys(others);
}

export async function runCommit(deps: CommitDependencies, request: CommitRequest): Promise<CommitResult> {
  const others = otherBuys({ coin: request.presaleId, address: deps.signer.address }, request.beside);
  const blockers = deps.blockers ?? [];
  // Checked again here, not only when the dialog opened: a manifest can stop
  // being readable, and a sale can close, while the dialog is open.
  if (blockers.length > 0) return { status: "blocked", reasons: blockers };

  if (!await beforeTransaction("Commit", deps.api.signal)) return notSigned({ status: "unsigned", reason: "rejected" });
  const { signer } = deps;
  const stopped = await lookAtOtherBuys(deps, others);
  if (stopped) return stopped;
  /** `phase` shows again as soon as a repeat is on its way: it may send the buy. */
  const inLine = (phase: CommitPhase): SocialApiOptions => ({
    ...deps.api, busyWaitsMs: RUSH_WAITS_MS, onBusy: () => deps.onPhase?.("waiting"), onRepeat: () => deps.onPhase?.(phase),
  });
  deps.onPhase?.("preparing");
  // The server builds the commit for the account's Blast wallet: it holds the
  // deployment, the browser does not.
  const built = await requestCommitBuild(inLine("preparing"), {
    presale_id: request.presaleId,
    pay_with: request.order.payWith,
    amount: request.order.amount,
    ...(request.order.swapQuoteId ? { swap_quote_id: request.order.swapQuoteId } : {}),
    ...(request.order.allowlist ? { allowlist: request.order.allowlist } : {}),
  });
  if (built.status !== "ok") return buildFailure(built);
  const order = built.body;
  // Built for another wallet (the Blast wallet changed under the dialog), or another sale: nothing is signed.
  if (normalizeSuiAddress(order.sender) !== normalizeSuiAddress(signer.address) || order.presale_id !== request.presaleId) {
    return { status: "failed", message: diagnosticMessage(COMMIT_WALLET_NOT_READY, { code: "request_failed" }), digest: null };
  }
  let kind: Uint8Array;
  try {
    kind = fromBase64(order.transaction_kind_bytes);
  } catch {
    return { status: "failed", message: diagnosticMessage(COMMIT_BYTES_CHANGED, { code: "invalid_response" }), digest: null };
  }

  const intent: IntentRequest = {
    presaleId: request.presaleId,
    digest: "",
    sourceEntryId: request.sourceEntryId ?? null,
    why: request.why?.trim() ? request.why : null,
    // Exactly what the server built, for the account's log (R3-27).
    log: { quoteType: order.quote_type, quoteAmount: order.amount, usdValue: request.usdValue ?? null },
  };
  // Every commit registers, with or without a why or a source item: the
  // registration is also the commit's row in the account's transaction log
  // (R3-27), which the social worker settles from the chain. T-024-AC-3's
  // "no call without a why and a source" predates the log; the conflict is
  // reported in T-024's record. The call still never blocks (AC-096).
  const register = (digest: string, bytes: Uint8Array) =>
    registerIntentWithin(deps.api, { ...intent, digest, transactionBytes: toBase64(bytes) });

  // A swap-and-commit arrives already sponsored: the server reserved its gas while building it,
  // because the public sponsor route admits only configured swap packages, not the aggregator's route.
  let reservation = order.sponsored;
  if (!reservation) {
    const sponsored = await requestSponsorship(inLine("preparing"), {
      sender: signer.address,
      presale_id: request.presaleId,
      transaction_kind_bytes: order.transaction_kind_bytes,
      intent: "commit",
    });
    if (sponsored.status !== "ok") return { status: "failed", message: commitRefusalMessage(sponsored), digest: null };
    reservation = sponsored.body;
  }
  const bytes = readSponsoredBytes(reservation.transaction_bytes, kind, signer.address);
  if (bytes === null) return { status: "failed", message: diagnosticMessage(COMMIT_BYTES_CHANGED, { code: "invalid_response" }), digest: null };

  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  deps.onDigest?.(digest);
  const recorded = await register(digest, bytes);

  deps.onPhase?.("signing");
  const signed = await signExactly(signer, bytes, deps.api.signal);
  if (signed.status === "unsigned") return notSigned(signed);

  // Another tab may have sent one meanwhile.
  const claim = await claimBuy(others, digest, bytes);
  return claim.stopped ?? sendBuy(deps, others.place, {
    digest,
    before: claim.before,
    amount: order.amount,
    recorded,
    send: () => sendSponsored(inLine("executing"), reservation.reservation_id, signed.signature),
  });
}

type SignedBuy = Readonly<{ digest: string; before: string | null | undefined; amount: string; recorded: Awaited<ReturnType<typeof registerIntentWithin>>; send: () => Promise<Sent> }>;

/** Sends a signed buy and finds out how it ended. It is remembered until then (`claimBuy`). */
async function sendBuy(deps: CommitDependencies, place: Place, { digest, before, amount, recorded, send }: SignedBuy): Promise<CommitResult> {
  deps.onPhase?.("executing");
  const sent = await send();
  if (sent.status === "refused") {
    await unclaimBuy(place, digest, before);
    return { status: "failed", message: commitRefusalMessage(sent.refusal), digest };
  }
  const end = await settledBuy(deps, digest, sent.executed);
  if (end === "failed") await unclaimBuy(place, digest, before);
  else if (end !== "pending") dropOpenTrade(place, digest, end);
  switch (end) {
    case "pending":
      return {
        status: "pending",
        message: diagnosticMessage(lastMayLand("buy"), { code: "execution_unconfirmed", requestId: sent.requestId }),
        digest,
      };
    case "failed":
      return { status: "failed", message: diagnosticMessage("The buy failed on Sui. Your coins did not move.", { code: "execution_failed" }), digest };
    case "confirmed":
      return { status: "sent", digest, amount, why: recorded?.why ?? null, registered: recorded !== null };
  }
}

/** Nothing was sent: the signer declined, failed, or (a wallet session) signed other bytes than the sponsor's. */
function notSigned(unsigned: Unsigned): CommitResult {
  if (unsigned.reason === "mismatch") {
    return { status: "failed", message: diagnosticMessage(COMMIT_WALLET_BYTES_CHANGED, { code: "invalid_response" }), digest: null };
  }

  return unsigned.reason === "rejected"
    ? { status: "refused", message: COMMIT_SIGNATURE_REFUSED, cancelled: true }
    : { status: "refused", message: diagnosticMessage("Your wallet could not sign it. Nothing was sent.", { code: "sign_failed" }) };
}
