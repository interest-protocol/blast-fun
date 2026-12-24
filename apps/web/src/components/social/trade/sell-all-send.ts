import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import {
  SELL_ALL_MAX_COINS,
  SELL_ALL_PATH,
  sellAllBuildSchema,
  type SellAllBuild,
  type SellAllCoin,
  type SellAllRequest,
} from "@blast/core/modules/social/contracts/sell-all.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";
import { callSocialApi, exactSocialResponse } from "#web/components/social/social-api.ts";
import { executeOnFullnode, sendSponsored, signExactly, type SponsoredSigner } from "#web/components/social/sponsored-transaction.ts";
import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { diagnosticMessage, publicErrorCopy, publicErrorMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";

import { accountSwitchPending } from "../account-selection.ts";
import { blastWalletSigner } from "../commit/commit-signers.ts";
import { TRADE_BYTES_CHANGED, TRADE_BYTES_UNEXPECTED, TRADE_NOT_SIGNED } from "../trades/trade-flow.ts";
import { clearSentSale, readSentSale, saveSentSale } from "./sent-sale.ts";
import { WALLET_NOT_READY, type TradeSendDependencies } from "./trade-send.ts";
import { readTradeSettlement } from "./trade-settlement.ts";

/**
 * Sells many coins with one wallet pop-up (Jose, 2026-12-24): the server puts every coin it can in one transaction,
 * the wallet signs exactly that, and only coins that did not fit wait for a second one, once the first has landed.
 */

export type SellAllStep = Readonly<{
  phase: "preparing" | "signing" | "selling";
  /** Which transaction this is, from 1. */
  sale: number;
  /** Coins wait for one more after it. */
  more: boolean;
  /** The trader's own wallet asks before it signs; a Blast wallet does not. */
  asks: boolean;
}>;

export type SellAllInput = Pick<SellAllRequest, "payout" | "slippage_bps"> & Readonly<{
  coins: readonly SellAllCoin[];
  /** The wallet the list on screen belongs to. */
  walletAddress: string;
  onStep?: (step: SellAllStep) => void;
}>;

export type SellAllEnd = Readonly<{
  /** The coins of the transactions that landed. */
  sold: readonly string[];
  /** What came in, in the payout's atoms. */
  received: bigint;
  /** The last transaction that landed. */
  digest: string | null;
  kept: SellAllBuild["kept"];
  stopped: SaleStop | null;
}>;

/** Why a sale ended with coins left to sell. `unsettled`: `coins` were sent, and Sui has not said how it ended. */
export type SaleStop =
  | Readonly<{ kind: "cancelled" | "failed"; message: string; digest?: string }>
  | Readonly<{ kind: "unsettled"; coins: readonly string[]; digest: string }>;

export type SellAllDependencies = Pick<TradeSendDependencies, "api" | "client" | "wallet" | "embedded" | "walletSigner" | "moved"> & Readonly<{
  /** The account that pressed is still the one signed in. */
  canSubmit: () => boolean;
}>;

/** A transaction the wallet signed lands well within it, or never does. */
const SALE_LANDS_WITHIN_MS = 3 * 60_000;
const STILL_GOING = "Your last sale is still going through. Try again in a minute.";
const SALE_FAILED = "The sale failed on Sui. You still have your coins.";

class SaleStopped extends Error {
  readonly why: SaleStop;
  constructor(why: SaleStop) {
    super("The sale stopped.");
    this.why = why;
  }
}

const failed = (message: string, code: string, diagnostic: ErrorDiagnostic = {}) => new SaleStopped({ kind: "failed", message: diagnosticMessage(message, { ...diagnostic, code }) });

/** Sells the coins; it never throws, and says what sold, what stayed and why it stopped. */
export async function sellAllCoins(deps: SellAllDependencies, input: SellAllInput): Promise<SellAllEnd> {
  const sold: string[] = [];
  const kept: SellAllBuild["kept"][number][] = [];
  let received = 0n;
  let digest: string | null = null;
  let stopped: SaleStop | null = null;
  try {
    const { signer, asks } = await sellerOf(deps, input);
    let waiting = input.coins;
    for (let sale = 1; waiting.length > 0; sale += 1) {
      const batch = waiting.slice(0, SELL_ALL_MAX_COINS);
      const rest = waiting.slice(SELL_ALL_MAX_COINS);
      input.onStep?.({ phase: "preparing", sale, more: rest.length > 0, asks });
      const build = await askForSale(deps, input, batch, signer.address);
      kept.push(...build.kept);
      const later = new Set(build.later);
      const next = [...batch.filter((coin) => later.has(coin.coin_type)), ...rest];
      if (next.length >= waiting.length) throw failed(publicErrorCopy("service_unavailable"), "service_unavailable");
      if (build.sale) {
        const step = { sale, more: next.length > 0, asks };
        const bytes = await saleBytes(deps, build.sale.transaction, signer.address);
        const signature = await signSale(deps, input, signer, bytes, step, build.sale.transaction.expires_at_ms);
        input.onStep?.({ phase: "selling", ...step });
        const signed = { bytes, digest: TransactionDataBuilder.getDigestFromBytes(bytes), signature, coins: build.sold.map((coin) => coin.coin_type) };
        received += await sendSale(deps, build.sale.transaction, { ...signed, payoutType: build.payout_type, seller: signer.address });
        digest = signed.digest;
        sold.push(...signed.coins);
      }
      waiting = next;
    }
  } catch (error) {
    stopped = error instanceof SaleStopped ? error.why : { kind: "failed", message: publicErrorMessage(error, "The sale stopped. Check your activity before trying again.") };
  }
  return { sold, received, digest, kept, stopped };
}

/** The wallet that sells: the one on screen, with no earlier sale of its own still on the way (a reload forgets the page, not the sale). */
async function sellerOf(deps: SellAllDependencies, input: SellAllInput): Promise<Readonly<{ signer: SponsoredSigner; asks: boolean }>> {
  const wallet = await deps.wallet();
  const signer = wallet?.address === input.walletAddress ? blastWalletSigner(wallet, deps.embedded, deps.walletSigner) : null;
  if (signer === null) throw failed(WALLET_NOT_READY, "signer-unavailable");
  const before = readSentSale(signer.address);
  if (before) {
    const now = await readTradeSettlement(deps.client(), before.digest).catch(() => "pending" as const);
    if (now === "pending" && Date.now() - before.sentAt < SALE_LANDS_WITHIN_MS) throw failed(STILL_GOING, "execution_unconfirmed");
    clearSentSale(signer.address);
  }
  return { signer, asks: wallet?.signer !== "privy" };
}

/** The server's sale of these coins, refused unless it sells what was asked, from this wallet, for no less than was seen. */
async function askForSale(deps: SellAllDependencies, input: SellAllInput, coins: readonly SellAllCoin[], seller: string): Promise<SellAllBuild> {
  checkSeller(deps);
  const { payout, slippage_bps } = input;
  const answer = await callSocialApi(deps.api, SELL_ALL_PATH, { method: "POST", body: { payout, slippage_bps, coins } }, exactSocialResponse(sellAllBuildSchema));
  if (answer.status !== "ok") throw failed(publicErrorCopy(answer.code), answer.code ?? "request_failed", answer);
  const { body } = answer;
  const asked = new Map(coins.map((coin) => [coin.coin_type, coin]));
  const least = body.sold.reduce((sum, coin) => sum + BigInt(asked.get(coin.coin_type)?.min_out ?? 0), 0n);
  const asAsked = normalizeSuiAddress(body.sender) === normalizeSuiAddress(seller)
    && normalizeStructTag(body.payout_type) === normalizeStructTag(SOCIAL_TRADE_BASE_COINS[payout])
    && body.sold.every((coin) => asked.get(coin.coin_type)?.amount === coin.amount)
    && (body.sale === null || BigInt(body.sale.minimum_out) >= least);
  if (!asAsked) throw failed(TRADE_BYTES_UNEXPECTED, "invalid_response");
  return body;
}

type SaleTransaction = NonNullable<SellAllBuild["sale"]>["transaction"];

/** The exact bytes to sign: Blast's with its gas, or, when the wallet pays, built here with the wallet's own. */
async function saleBytes(deps: SellAllDependencies, transaction: SaleTransaction, seller: string): Promise<Uint8Array> {
  if (transaction.payer === "wallet") {
    const tx = Transaction.fromKind(transaction.transaction_kind_bytes);
    tx.setSender(seller);
    return tx.build({ client: deps.client() }).catch(() => { throw failed("Your wallet needs more SUI for the network fee. Nothing was sent.", "insufficient_balance"); });
  }
  try {
    const bytes = fromBase64(transaction.transaction_bytes);
    const sender = bcs.TransactionData.parse(bytes).V1?.sender;
    if (sender && normalizeSuiAddress(sender) === normalizeSuiAddress(seller)) return bytes;
  } catch { /* Not a transaction: refused below. */ }
  throw failed(TRADE_BYTES_UNEXPECTED, "invalid_response");
}

function checkSeller(deps: SellAllDependencies): void {
  if (accountSwitchPending() || deps.api.signal?.aborted || !deps.canSubmit()) throw failed("Your account changed. Nothing was sent.", "wallet_changed");
}

async function signSale(deps: SellAllDependencies, input: SellAllInput, signer: SponsoredSigner, bytes: Uint8Array, step: Omit<SellAllStep, "phase">, expiresAtMs: number): Promise<string> {
  if (!await beforeTransaction("Sell all", deps.api.signal)) throw new SaleStopped({ kind: "cancelled", message: TRADE_NOT_SIGNED });
  checkSeller(deps);
  input.onStep?.({ phase: "signing", ...step });
  const signed = await signExactly(signer, bytes, deps.api.signal);
  if (signed.status === "unsigned") {
    if (signed.reason === "rejected") throw new SaleStopped({ kind: "cancelled", message: TRADE_NOT_SIGNED });
    if (signed.reason === "mismatch") throw failed(TRADE_BYTES_CHANGED, "invalid_response");
    throw new SaleStopped({ kind: "failed", message: publicErrorMessage(signed.error, "Your wallet could not sign. Reconnect it and retry. Nothing was sent.", "sign_failed") });
  }
  checkSeller(deps);
  if (Date.now() >= expiresAtMs) throw failed("That took too long, so the prices are old. Nothing was sent. Try again.", "expired");
  return signed.signature;
}

type SignedSale = Readonly<{ bytes: Uint8Array; digest: string; signature: string; coins: readonly string[]; payoutType: string; seller: string }>;

/** Sends one signed sale and waits for Sui; what it brought in. The digest is kept first, so a reload cannot sell the same coins again. */
async function sendSale(deps: SellAllDependencies, transaction: SaleTransaction, sale: SignedSale): Promise<bigint> {
  const { bytes, digest, signature, coins, payoutType, seller } = sale;
  saveSentSale(seller, { digest, sentAt: Date.now() });
  const client = deps.client();
  const sent = transaction.payer === "blast" ? await sendSponsored(deps.api, transaction.reservation_id, signature) : await executeOnFullnode(client, bytes, signature);
  if (sent.status === "refused") {
    clearSentSale(seller);
    throw failed(publicErrorCopy(sent.refusal.code), sent.refusal.code, sent.refusal);
  }
  const landed = await landing(client, digest);
  deps.moved();
  if (landed === null) throw new SaleStopped({ kind: "unsettled", coins, digest });
  clearSentSale(seller);
  if (!landed.success) throw new SaleStopped({ kind: "failed", message: diagnosticMessage(SALE_FAILED, { code: "execution_failed" }), digest });
  return landed.changes
    .filter((change) => normalizeSuiAddress(change.address) === normalizeSuiAddress(seller) && normalizeStructTag(change.coinType) === normalizeStructTag(payoutType))
    .reduce((sum, change) => sum + BigInt(change.amount), 0n);
}

/** How a sent sale ended, or null while Sui does not show it. */
async function landing(client: ClientWithCoreApi, digest: string) {
  try {
    const result = await client.core.waitForTransaction({ digest, timeout: SALE_LANDS_WITHIN_MS, include: { effects: true, balanceChanges: true } });
    return { success: result.$kind === "Transaction", changes: (result.Transaction ?? result.FailedTransaction).balanceChanges };
  } catch {
    return null;
  }
}
