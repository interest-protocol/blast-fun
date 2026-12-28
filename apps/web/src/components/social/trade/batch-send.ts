import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { TRADE_BATCH_PATH, tradeBatchBuildSchema, type BatchTrade, type TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { payoutCheckFailed } from "@blast/core/modules/social/trades/payout-check.ts";
import { lastMoment, leaveOpenTrade, lookAtTrade } from "#web/components/launchpad/trade/open-trade.ts";
import { callSocialApi, exactSocialResponse } from "#web/components/social/social-api.ts";
import { executeOnFullnode, sendSponsored, signExactly, type Sent, type SponsoredSigner } from "#web/components/social/sponsored-transaction.ts";
import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { diagnosticMessage, publicErrorCopy, publicErrorMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";
import { isGasBalanceError } from "#web/lib/sui-signing.ts";

import { accountSwitchPending } from "../account-selection.ts";
import { blastWalletSigner } from "../commit/commit-signers.ts";
import { TRADE_BYTES_CHANGED, TRADE_BYTES_UNEXPECTED, TRADE_NOT_SIGNED } from "../trades/trade-flow.ts";
import { clearSentTrade, saveSentTrade, type SentTrade } from "./sent-trades.ts";
import type { TradeLook } from "./trade-kit.ts";
import { WALLET_NOT_READY, type TradeSendDependencies } from "./trade-send.ts";
import { readTradeSettlement } from "./trade-settlement.ts";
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

/** Has the wallet sign the batch. `asking` runs right before its window opens; `action` names it while the trader's own delay counts down. */
export async function signBatch(deps: BatchDependencies, signer: BatchSigner, build: TradeBatchBuild & Readonly<{ transaction: BatchTransaction }>, asking: () => void, action = "Trade"): Promise<SignedBatch> {
  const { transaction, trades } = build;
  const bytes = await bytesToSign(deps, transaction, signer);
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

/** Sends a signed batch and waits for Sui, for as long as the wallet's next trades can wait. */
export async function sendBatch(deps: BatchDependencies, batch: SignedBatch, wallet: string, coins: SentTrade["coins"], by: Pick<SentTrade, "sellAll"> = {}): Promise<BatchEnd> {
  const { bytes, digest, signature, transaction } = batch;
  const sponsored = transaction.payer === "blast";
  const sent: SentTrade = { digest, sentAt: Date.now(), sponsored, coins, ...by, objects: ownObjects(bytes) };
  saveSentTrade(wallet, sent);
  const client = deps.client();
  const send = (): Promise<Sent> => transaction.payer === "blast" ? sendSponsored(deps.api, transaction.reservation_id, signature) : executeOnFullnode(client, bytes, signature);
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

/** The coin whose trade a Move abort came from, or whose payout was below its minimum. The commands before the first trade only take money from the wallet. */
function failedCoin({ bytes, trades }: SignedBatch, error: SuiClientTypes.ExecutionError): string | null {
  const commands = bcs.TransactionData.parse(bytes).V1?.kind.ProgrammableTransaction?.commands;
  if (error.command === undefined || commands === undefined) return null;
  if (error.$kind !== "MoveAbort" && !payoutCheckFailed(error, error.command, commands)) return null;
  const after = commands.length - error.command - 1;
  return trades.find((trade) => trade.commands_after <= after)?.coin_type ?? null;
}

/** How long the wallet's next trades wait for one that Sui does not show. */
const LANDING_MS = 45_000;
/** After each of these, it is checked whether the transaction can still run at all, for as long at most. */
const LOOK_MS = 8_000;

/** The sent transaction once Sui ran it; `never` when it can no longer run; null while nobody can say. */
async function landing(client: ClientWithCoreApi, sent: SentTrade): Promise<Landed | "never" | null> {
  const until = Date.now() + LANDING_MS;
  while (Date.now() < until) {
    const result = await client.core.waitForTransaction({ digest: sent.digest, timeout: LOOK_MS, include: { effects: true, balanceChanges: true, events: true } }).catch(() => null);
    if (result) return result.Transaction ?? result.FailedTransaction;
    if (await neverRuns(client, sent)) return "never";
  }
  return null;
}

/** The objects only this transaction may use at this version: the wallet's coins, and the coins that pay the gas. */
export function ownObjects(bytes: Uint8Array): SentTrade["objects"] {
  const data = bcs.TransactionData.parse(bytes).V1;
  const inputs = data?.kind.ProgrammableTransaction?.inputs.flatMap((input) => input.Object?.ImmOrOwnedObject ?? []) ?? [];
  return [...inputs, ...(data?.gasData.payment ?? [])].map(({ objectId, version }) => ({ id: objectId, version: String(version) }));
}

/**
 * Whether a transaction that Sui does not show can never run: another one used up a coin object it holds, at the same
 * version. Sui runs one transaction per object version, so this is proof; a lost answer or a slow node is not.
 */
async function neverRuns(client: ClientWithCoreApi, { digest, objects }: SentTrade): Promise<boolean> {
  const signal = AbortSignal.timeout(LOOK_MS);
  for (const { id, version } of objects) {
    try {
      const { object } = await client.core.getObject({ objectId: id, include: { previousTransaction: true }, signal });
      const user = object.previousTransaction;
      if (object.version === version || !user || user === digest) continue;
      const result = await client.core.getTransaction({ digest: user, include: { effects: true }, signal });
      const { effects } = result.Transaction ?? result.FailedTransaction;
      if (effects.changedObjects.some((change) => normalizeSuiAddress(change.objectId) === normalizeSuiAddress(id) && change.inputVersion === version)) return true;
    } catch { /* This object says nothing; another may. */ }
  }
  return false;
}

/**
 * Finds out how a sent batch ended, one look at a time whoever asks, and then forgets it. One that Sui no longer knows
 * is `gone`, not failed: a node may have dropped it, and only `neverRuns` is proof that nothing was traded.
 */
export function sentTradeCheck(client: ClientWithCoreApi, wallet: string, sent: SentTrade, settled: () => void): () => Promise<TradeLook> {
  const untilMs = lastMoment(sent.sentAt, sent.sponsored);
  let look: Promise<TradeLook> | null = null;
  const read = async (): Promise<TradeLook> => {
    const shown = await lookAtTrade(() => readTradeSettlement(client, sent.digest), untilMs).catch(() => "pending" as const);
    const open = shown === "pending" || shown === "gone";
    const now = open && await neverRuns(client, sent) ? "failed" : shown;
    if (now === "pending") look = null;
    else {
      clearSentTrade(wallet, sent);
      settled();
    }
    return now;
  };
  return () => look ??= read();
}
