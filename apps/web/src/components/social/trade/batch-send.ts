import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { TRADE_BATCH_PATH, tradeBatchBuildSchema, type BatchTrade, type TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { couldRepeat, leaveOpenTrade, repeatRefused, type OpenTrade } from "#web/components/launchpad/trade/open-trade.ts";
import { callSocialApi, exactSocialResponse } from "#web/components/social/social-api.ts";
import { executeOnFullnode, sendSponsored, signExactly, type Sent, type SponsoredSigner } from "#web/components/social/sponsored-transaction.ts";
import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { diagnosticMessage, publicErrorCopy, publicErrorMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";
import { browserKeepsNothing } from "#web/lib/browser-storage.ts";
import { isGasBalanceError } from "#web/lib/sui-signing.ts";

import { accountSwitchPending } from "../account-selection.ts";
import { blastWalletSigner } from "../commit/commit-signers.ts";
import { TRADE_BYTES_CHANGED, TRADE_BYTES_UNEXPECTED, TRADE_NOT_SIGNED } from "../trades/trade-flow.ts";
import { LOOK_MS, boundsOf, neverRuns, sentTradeCheck } from "./sent-trade-check.ts";
import { clearSentTrade, roomForSentTrade, saveSentTrade, type SentTrade } from "./sent-trades.ts";
import type { TradeLook } from "./trade-kit.ts";
import { WALLET_NOT_READY, type TradeSendDependencies } from "./trade-send.ts";
import { inTime, STEP_MS } from "./trade-turns.ts";

/**
 * Many trades as one transaction, so one wallet pop-up: the server builds it, the wallet signs exactly that, and it
 * goes out once. What was sent is kept first (`sent-trades.ts`), so a reload still says how it ended.
 */

/** One trade, and what the trader agreed to: the server may answer no other. */
export type BatchAsk = Readonly<{ trade: BatchTrade; inCoin: string; amountIn: bigint; outCoin: string; minOut: bigint }>;

export type BatchDependencies = Pick<TradeSendDependencies, "api" | "client" | "wallet" | "stillActive" | "embedded" | "walletSigner" | "moved"> & Readonly<{
  /** The account that pressed is still the one signed in. */
  canSubmit: () => boolean;
}>;

type Shown = Readonly<{ events: true; balanceChanges: true; effects: true }>;
/** The transaction as Sui ran it. */
export type Landed = SuiClientTypes.Transaction<Shown>;

export type BatchEnd =
  | Readonly<{ status: "landed"; transaction: Landed }>
  /** Sui refused it whole: nothing in it was traded. `transaction`: what it still cost a wallet that pays its own fee; null when it never ran. `coin`: the trade it failed on, when Sui names one. */
  | Readonly<{ status: "failed"; digest: string; coin: string | null; busy: boolean; transaction: Landed | null }>
  /** It may still land; `check` finds out. */
  | Readonly<{ status: "sent"; digest: string; check: () => Promise<TradeLook> }>;

/** The batch ended before anything reached Sui. The message is for the trader. */
export class BatchStopped extends Error {
  /** `cancelled`: the trader said no. `unused`: signed, and turned away before it was sent. */
  readonly why: "cancelled" | "failed" | "unused";
  /** The trader's own countdown was on screen, and ended in a no. */
  readonly delayed: boolean;
  constructor(message: string, why: BatchStopped["why"] = "failed", delayed = false) {
    super(message);
    this.why = why;
    this.delayed = delayed;
  }
}

const stopped = (message: string, code: string, diagnostic: ErrorDiagnostic = {}, why?: BatchStopped["why"]) => new BatchStopped(diagnosticMessage(message, { ...diagnostic, code }), why);

/** A step before anything is sent. One that nobody answers ends the batch, so that the wallet's next trades can go. */
function beforeSending<Answer>(step: () => Promise<Answer>): Promise<Answer> {
  return inTime(step, STEP_MS, () => stopped("That took too long. Nothing was sent. Try again.", "timeout"));
}

/** `asks`: it opens a window of its own, which shows the trader what they pay. */
export type BatchSigner = SponsoredSigner & Readonly<{ asks: boolean }>;

/** The wallet that signs, and whether it opens a window to ask. */
export async function batchSigner(deps: BatchDependencies, walletAddress: string): Promise<Readonly<{ signer: BatchSigner; asks: boolean }>> {
  const wallet = await beforeSending(() => deps.wallet());
  const same = wallet?.address != null && normalizeSuiAddress(wallet.address) === normalizeSuiAddress(walletAddress);
  const signer = same ? blastWalletSigner(wallet, deps.embedded, deps.walletSigner) : null;
  if (signer === null) throw stopped(WALLET_NOT_READY, "signer-unavailable");
  const asks = wallet?.signer !== "privy";
  return { signer: { ...signer, asks }, asks };
}

const sameCoin = (a: string, b: string) => normalizeStructTag(a) === normalizeStructTag(b);

/** The server's transaction of these trades, refused unless each is just what was asked, from this wallet. */
export async function askForBatch(deps: BatchDependencies, asks: readonly BatchAsk[], sender: string): Promise<TradeBatchBuild> {
  checkAccount(deps, sender);
  const answer = await beforeSending(() => callSocialApi(deps.api, TRADE_BATCH_PATH, { method: "POST", body: { trades: asks.map((ask) => ask.trade) } }, exactSocialResponse(tradeBatchBuildSchema)));
  if (answer.status !== "ok") throw stopped(publicErrorCopy(answer.code), answer.code ?? "request_failed", answer);
  const { body } = answer;
  const asked = new Map(asks.map((ask) => [ask.trade.coin_type, ask]));
  const answered = [...body.trades.map((trade) => trade.coin_type), ...body.later, ...body.left_out.map((trade) => trade.coin_type)];
  const asAsked = normalizeSuiAddress(body.sender) === normalizeSuiAddress(sender)
    && answered.length === asks.length && new Set(answered).size === asks.length && answered.every((coin) => asked.has(coin))
    && (body.transaction === null) === (body.trades.length === 0)
    && body.trades.every((trade) => {
      const ask = asked.get(trade.coin_type)!;
      return BigInt(trade.amount_in) === ask.amountIn && BigInt(trade.min_out) >= ask.minOut && sameCoin(trade.in_coin, ask.inCoin) && sameCoin(trade.out_coin, ask.outCoin);
    });
  if (!asAsked) throw stopped(TRADE_BYTES_UNEXPECTED, "invalid_response");
  return body;
}

/** One tap can't ask, and nobody looks for an old order's end from here: so that selling never gets stuck, a sale minds only what went out this recently. */
const SALE_MINDS_MS = 2 * 60_000;
/** The coin's own form looks up how the last buy ended, and can ask before another one. */
const BUY_REFUSED = "Nothing was sent. Your last buy may still go through. Open the coin to check it.";

/**
 * Why this trade may not go out: another one of its coin and side may still go through, whichever form sent it. Null
 * when none may. It answers at once: after the signature, a wait would let the wallet or the price change unseen.
 * `beside`: the open trades it was pressed next to, knowingly.
 */
export function repeatOf(wallet: string, { trade }: BatchAsk, side: "buy" | "sell", beside: readonly string[]): string | null {
  const places = [trade.coin_type, ...("launch_id" in trade && trade.launch_id ? [trade.launch_id] : [])];
  // A clock that was set back since must not hold a sale longer.
  const minds = ({ atMs }: OpenTrade) => side === "buy" || Math.abs(Date.now() - atMs) < SALE_MINDS_MS;
  return places.some((coin) => couldRepeat({ coin, address: wallet }, side, beside).some(minds)) ? (side === "buy" ? BUY_REFUSED : repeatRefused(side)) : null;
}

type BatchTransaction = NonNullable<TradeBatchBuild["transaction"]>;

export type SignedBatch = Readonly<{
  bytes: Uint8Array;
  digest: string;
  signature: string;
  transaction: BatchTransaction;
  /** Which trade a command that failed belongs to. */
  trades: TradeBatchBuild["trades"];
}>;

/** The trades with the wallet's own gas. Only a wallet that asks shows its trader the fee, so no other pays one. */
async function onOwnGas(deps: BatchDependencies, kind: string, { address, asks }: BatchSigner): Promise<Uint8Array> {
  if (!asks) throw stopped("Blast can’t pay the network fee right now. Nothing was sent. Try again.", "sponsorship_unavailable");
  const tx = Transaction.fromKind(kind);
  tx.setSender(address);
  return beforeSending(() => tx.build({ client: deps.client() }).catch((error: unknown) => {
    if (isGasBalanceError(error)) throw stopped("Your wallet needs more SUI for the network fee. Nothing was sent.", "insufficient_balance");
    throw stopped("Nothing was sent. Try again.", "service_unavailable");
  }));
}

/** The exact bytes to sign: Blast's with its gas, or, when the wallet pays, built here with the wallet's own. */
async function bytesToSign(deps: BatchDependencies, transaction: BatchTransaction, signer: BatchSigner): Promise<Uint8Array> {
  if (transaction.payer === "wallet") return onOwnGas(deps, transaction.transaction_kind_bytes, signer);
  try {
    const bytes = fromBase64(transaction.transaction_bytes);
    const signs = bcs.TransactionData.parse(bytes).V1?.sender;
    if (signs && normalizeSuiAddress(signs) === normalizeSuiAddress(signer.address)) return bytes;
  } catch { /* Not a transaction: refused below. */ }
  throw stopped(TRADE_BYTES_UNEXPECTED, "invalid_response");
}

/** Until it is sent: another account, or another wallet of this one, ends it. */
function checkAccount(deps: BatchDependencies, address: string): void {
  if (accountSwitchPending() || deps.api.signal?.aborted || !deps.canSubmit() || !deps.stillActive(address)) throw stopped("Your account changed. Nothing was sent.", "wallet_changed");
}

function checkAge({ expires_at_ms }: BatchTransaction): void {
  if (Date.now() >= expires_at_ms) throw stopped("That took too long, so the prices are old. Nothing was sent. Try again.", "expired");
}

type SignSteps = Readonly<{
  /** Names it while the trader's own delay counts down. */
  action?: string;
  /** Looks at what will be signed, before anyone is asked for anything. It throws to stop it. */
  check?: (bytes: Uint8Array) => Promise<void>;
}>;

/** Has the wallet sign the batch. `asking` runs right before its window opens. */
export async function signBatch(deps: BatchDependencies, signer: BatchSigner, build: TradeBatchBuild & Readonly<{ transaction: BatchTransaction }>, asking: () => void, { action = "Trade", check }: SignSteps = {}): Promise<SignedBatch> {
  const { transaction, trades } = build;
  const bytes = await bytesToSign(deps, transaction, signer);
  await check?.(bytes);
  const goes = beforeTransaction(action, deps.api.signal);
  // Only a countdown that was on screen makes it wait for an answer.
  if (!await goes) throw new BatchStopped(TRADE_NOT_SIGNED, "cancelled", typeof goes !== "boolean");
  checkAccount(deps, signer.address);
  checkAge(transaction);
  asking();
  const sign = () => signExactly(signer, bytes, deps.api.signal);
  const signed = await (signer.asks ? sign() : beforeSending(sign));
  if (signed.status === "unsigned") {
    if (signed.reason === "rejected") throw new BatchStopped(TRADE_NOT_SIGNED, "cancelled");
    if (signed.reason === "mismatch") throw stopped(TRADE_BYTES_CHANGED, "invalid_response");
    throw new BatchStopped(publicErrorMessage(signed.error, "Your wallet could not sign. Reconnect it and retry. Nothing was sent.", "sign_failed"));
  }
  checkAccount(deps, signer.address);
  checkAge(transaction);
  return { bytes, digest: TransactionDataBuilder.getDigestFromBytes(bytes), signature: signed.signature, transaction, trades };
}

/** What the browser keeps of a batch, from its bytes. */
export function sentBatch(bytes: Uint8Array, { payer }: BatchTransaction, coins: SentTrade["coins"], by: Pick<SentTrade, "sellAll"> = {}): SentTrade {
  return { digest: TransactionDataBuilder.getDigestFromBytes(bytes), sentAt: Date.now(), sponsored: payer === "blast", coins, ...by, ...boundsOf(bytes) };
}

const noRoom = () => stopped("Your browser’s storage is full, so a reload could forget part of this trade. Nothing was sent. Trade the coins one at a time.", "storage_full");
/**
 * After a reload only the browser's records keep a trade from going out twice, so several coins go together only once
 * it has every record. One coin always goes, and so does everything in a browser that keeps nothing: without that,
 * nobody could trade there.
 */
const needsRecords = ({ coins }: SentTrade) => coins.length > 1 && !browserKeepsNothing();
/** Before the trader is asked for anything: whether the records will fit. */
export function checkRoom(wallet: string, sent: SentTrade): void {
  if (needsRecords(sent) && !roomForSentTrade(wallet, sent)) throw noRoom();
}

/** Sends a signed batch and waits for Sui, for as long as the wallet's next trades can wait. */
export async function sendBatch(deps: BatchDependencies, batch: SignedBatch, wallet: string, coins: SentTrade["coins"], by: Pick<SentTrade, "sellAll"> = {}): Promise<BatchEnd> {
  const { bytes, digest, signature, transaction } = batch;
  const sent = sentBatch(bytes, transaction, coins, by);
  // The room can go while the wallet asks.
  if (!saveSentTrade(wallet, sent) && needsRecords(sent)) {
    clearSentTrade(wallet, sent);
    throw noRoom();
  }
  const client = deps.client();
  const send = (): Promise<Sent> => transaction.payer === "blast" ? sendSponsored({ ...deps.api, withinMs: STEP_MS }, transaction.reservation_id, signature) : executeOnFullnode(client, bytes, signature);
  // One that nobody answers may be on Sui.
  const answer = await inTime(send, STEP_MS, () => new Error("no answer")).catch((): Sent => ({ status: "executed", executed: "unknown" }));
  if (answer.status === "refused") {
    clearSentTrade(wallet, sent);
    throw stopped(publicErrorCopy(answer.refusal.code), answer.refusal.code, answer.refusal, "unused");
  }
  const shown = await landing(client, sent);
  deps.moved();
  if (shown === null) {
    leaveOpenTrade(digest);
    return { status: "sent", digest, check: sentTradeCheck(client, wallet, sent, deps.moved) };
  }
  clearSentTrade(wallet, sent);
  if (shown !== "never" && shown.status.success) return { status: "landed", transaction: shown };
  const error = shown === "never" ? null : shown.status.error;
  return { status: "failed", digest, coin: error && failedCoin(batch, error), busy: error?.$kind === "CongestedObjects", transaction: shown === "never" ? null : shown };
}

/** The coin whose trade a Move abort came from. The commands before the first trade only take money from the wallet. */
function failedCoin({ bytes, trades }: SignedBatch, error: SuiClientTypes.ExecutionError): string | null {
  const commands = bcs.TransactionData.parse(bytes).V1?.kind.ProgrammableTransaction?.commands.length;
  if (error.$kind !== "MoveAbort" || error.command === undefined || commands === undefined) return null;
  const after = commands - error.command - 1;
  return trades.find((trade) => trade.commands_after <= after)?.coin_type ?? null;
}

/** How long the wallet's next trades wait for one that Sui does not show. After each look, it is checked whether it can still run at all. */
const LANDING_MS = 45_000;

/** The sent transaction once Sui ran it; `never` when it can no longer run; null while nobody can say. */
async function landing(client: ClientWithCoreApi, sent: SentTrade): Promise<Landed | "never" | null> {
  const until = Date.now() + LANDING_MS;
  while (Date.now() < until) {
    const result = await client.core.waitForTransaction({ digest: sent.digest, timeout: LOOK_MS, include: { effects: true, balanceChanges: true, events: true } }).catch(() => null);
    const shown = result?.Transaction ?? result?.FailedTransaction;
    if (shown?.digest === sent.digest) return shown;
    if (await neverRuns(client, sent)) return "never";
  }
  return null;
}
