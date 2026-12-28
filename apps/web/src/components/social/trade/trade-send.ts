import { createElement } from "react";
import { TradeFill } from "#web/components/blast-ui/CoinAmount.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import type { ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";

import type { CommitSigner } from "../commit/commit-flow";
import { blastWalletSigner } from "../commit/commit-signers";
import type { SocialApiOptions } from "#web/components/social/social-api.ts";
import type { SponsoredSigner } from "#web/components/social/sponsored-transaction.ts";
import { TRADE_NOT_SIGNED, type TradeResult, type runTrade as RunTrade } from "../trades/trade-flow";
import type { TransactionPress } from "../transaction-delay.ts";
import type { TradeSendInput, TradeSendResult, TradeSettlement } from "./trade-kit";
import { readTradeSettlement, tradeCheck } from "./trade-settlement";
import { normalizeStructTag } from "@mysten/sui/utils";
import { SOCIAL_TRADE_BASE_COINS, walletTradeGasBudget, type TradeFeeRequired } from "@blast/core/web/contracts/trades.ts";
import { tradeBalanceMessage } from "./trade-balance";
import { ownObjects } from "./own-objects.ts";
import { clearSentTrade, saveSentTrade, wasSent, type SentTrade } from "./sent-trades.ts";
import { dropOwnTrade, tradeToastId } from "../app-home/own-trades";
import { tradeWords } from "../app-home/trade-receipt-toast";
import { sentToast, tradedToast } from "./trade-result";
import { inTurn, NotSent } from "./trade-turns.ts";

/**
 * The trade kit's `send` (R3-55 over R3-31), apart from React so it is a
 * test: the Blast wallet read at the press picks the signer — an embedded
 * wallet signs with Privy's key, a wallet session signs in Slush; Blast's gas
 * pool sponsors both. A wallet session the server answers wallet-pays pays its own
 * fee — then `runTrade` builds, signs, executes and settles **the quote on
 * screen**: its `quote_id`, its `amount_in` (for a sell, the token amount, not
 * the dollars typed) and its `min_out`, so the fill is held to what the
 * person saw. A trade is built only once the wallet's earlier trades on the
 * same coin are over (`inTurn`). A fill toasts what filled, and the toast
 * sounds. A refusal other than a cancelled signature plays `error`. Either way
 * the balances are read again.
 */

export const WALLET_NOT_READY = "Your Blast wallet is not ready. Reload and try again.";

type TradeWallet = Pick<SocialWallet, "address" | "signer">;

export type TradeSendDependencies = Readonly<{
  api: SocialApiOptions;
  /** The press this trade came from: Escape stops it until its countdown is on screen. */
  press?: TransactionPress;
  /** Mainnet, for a trade the wallet pays for. */
  client: () => ClientWithCoreApi;
  /** The Blast wallet now. */
  wallet: () => Promise<TradeWallet | null>;
  /** Whether the account still trades with the wallet at `address` (`useCaptureActiveWallet`). */
  stillActive: (address: string) => boolean;
  /** Exact native SUI, read only when Blast cannot cover the fee. */
  suiBalance: (address: string) => Promise<bigint | null>;
  /** Privy's embedded signer (the sponsored arm), when its bridge is mounted. */
  embedded: (address: string) => CommitSigner | null;
  /** A wallet session's own signer (Slush): signs, executes nothing; Blast's gas wraps it when sponsored. */
  walletSigner: (address: string) => CommitSigner;
  /** The trade path itself (`trades/trade-flow.ts`), loaded when a trade runs. */
  flow: () => Promise<Readonly<{ runTrade: typeof RunTrade }>>;
  /** A fresh UUID v4 per trade the person asked for. */
  key: () => string;
  play: (cue: Readonly<{ kind: "error" }>) => void;
  toast: (title: string, options?: ToastOptions) => void;
  /** The trade is on screen, so the live tape leaves it out (`own-trades.ts`). */
  own?: (receiptId: string, coinType: string, side: "buy" | "sell") => void;
  /** The balances moved (or may have): every balance reads again. */
  moved: () => void;
  /** Keeps checking a trade that was sent and has not settled yet, and has every form of its wallet warn of it meanwhile. `over`: Sui does not know it any more. */
  follow?: (check: () => Promise<TradeSettlement>, wallet: string, sponsored: boolean, over: () => void) => void;
}>;

function signerForTrade(wallet: TradeWallet | null, deps: TradeSendDependencies, expectedAddress?: string) {
  if (expectedAddress !== undefined && wallet?.address !== expectedAddress) return null;
  return blastWalletSigner(wallet, deps.embedded, deps.walletSigner);
}

function walletFeeOffer(result: TradeFeeRequired, available: bigint | null, input: TradeSendInput, refuse: Refuse): TradeSendResult {
  const { quote, coins } = input;
  if (available === null) return refuse("balance_unavailable", diagnosticMessage("Your native SUI balance could not be checked. Refresh your wallet and try again.", { code: "balance_unavailable" }));
  const sui = SOCIAL_TRADE_BASE_COINS.sui;
  const budget = BigInt(result.requiredMist ?? walletTradeGasBudget(BigInt(result.feeMist)));
  const required = budget + (normalizeStructTag(quote.in_coin) === sui ? BigInt(quote.amount_in!) : 0n);
  if (available >= required) return result;
  const message = tradeBalanceMessage({ reason: "gas", coin_type: sui, required_atoms: required.toString(), available_atoms: available.toString() }, coins.in.symbol, coins.in.decimals);
  return { ...result, payable: false, message: `Blast can’t pay this trade’s network fee right now. ${message}` };
}

type Refuse = (code: string | null, message: string) => TradeSendResult;

export async function sendTrade(deps: TradeSendDependencies, input: TradeSendInput): Promise<TradeSendResult> {
  const refuse: Refuse = (code, message) => {
    if (code !== "rejected") deps.play({ kind: "error" });
    return { status: "refused", code, message };
  };
  const wallet = await deps.wallet();
  const signer = signerForTrade(wallet, deps, input.walletAddress);
  if (signer === null) return refuse("signer-unavailable", diagnosticMessage(WALLET_NOT_READY, { code: "signer-unavailable" }));
  const spends = input.acceptFee ? [input.quote.in_coin, SOCIAL_TRADE_BASE_COINS.sui] : [input.quote.in_coin];
  try {
    return await inTurn(signer.address, spends, async () => {
      deps.press?.signal.throwIfAborted();
      return sendInTurn(deps, input, signer, refuse);
    }, undefined, deps.press?.signal);
  } catch (error) {
    // Only the wait in line ends with the press's own reason. Any other error can come from a trade that was sent.
    if (deps.press?.signal.aborted && error === deps.press.signal.reason) return refuse("rejected", diagnosticMessage(TRADE_NOT_SIGNED, { code: "rejected" }));
    if (error instanceof NotSent) return refuse("not_sent", diagnosticMessage(error.message, { code: "not_sent" }));
    throw error;
  }
}

async function sendInTurn(deps: TradeSendDependencies, input: TradeSendInput, signer: SponsoredSigner, refuse: Refuse): Promise<TradeSendResult> {
  const { quote, coins } = input;
  if (quote.quote_id === null || quote.amount_in === null || quote.min_out === null) return refuse("quote_expired", diagnosticMessage("The quote expired. Refresh it and retry.", { code: "quote_expired" }));
  const { runTrade } = await deps.flow();
  const client = deps.client();
  // Another wallet of the account ends a trade that was not sent yet. One that was sent still says how it ended.
  const canSubmit = () => input.canSubmit?.() !== false && deps.stillActive(signer.address);
  // Only a trade that this try sent first is forgotten when it is refused: an earlier send of it may still land.
  let sentHere = false;
  const result = await runTrade(
    {
      api: deps.api, client, signer, onPhase: input.onPhase, canSubmit, press: deps.press,
      onSend: ({ digest }, bytes, sponsored) => {
        sentHere = !wasSent(signer.address, digest);
        saveSentTrade(signer.address, { digest, sentAt: Date.now(), sponsored, swap: true, coins: bothSides(input), objects: ownObjects(bytes) });
      },
    },
    {
      trackPending: input.trackPending,
      quoteId: quote.quote_id,
      amountIn: quote.amount_in,
      minOut: quote.min_out,
      idempotencyKey: input.idempotencyKey ?? deps.key(),
      acceptFee: input.acceptFee,
      inSymbol: coins.in.symbol,
      inDecimals: coins.in.decimals,
    },
  );
  const forget = () => forgetSent(signer.address, result);
  if (result.status === "traded" || (result.status === "failed" && !result.undecided && (sentHere || result.trade?.status === "failed"))) forget();
  if (deps.api.signal?.aborted || input.canSubmit?.() === false) {
    followSent(deps, signer.address, client, input, result, forget);
    return silentResult(result, client, input.trackPending);
  }
  if (result.status === "fee_required") return walletFeeOffer(result, await deps.suiBalance(signer.address), input, refuse);
  // Filled, refused or sent, a log row was written and the balances may have moved.
  const moved = () => { try { deps.moved(); } catch { /* Read refresh cannot change the execution outcome. */ } };
  moved();
  // Read while the trade was on its way, a balance can still be the old one: it is read again once the trade settles.
  const check = followSent(deps, signer.address, client, input, result, () => { forget(); moved(); });
  // Sent, and Sui has not said how it ended: it sounds when it settles, not now.
  if (result.status === "failed" && check) return { status: "refused", code: result.code, message: result.message };
  if (result.status === "failed") return refuse(result.code, result.message);
  const title = tradeTitle(deps, input, result);
  return settlementResult(result, title, input.trackPending ? check : undefined);
}

/** Hands the shell a check of a trade that was sent and may still settle, one a surface reports as refused included. */
function followSent(deps: TradeSendDependencies, wallet: string, client: ClientWithCoreApi, input: TradeSendInput, result: TradeResult, moved: () => void) {
  const digest = result.status === "fee_required" ? null : result.trade?.digest ?? null;
  const open = result.status === "pending" || (result.status === "failed" && result.undecided === true);
  if (!open || digest === null) return undefined;
  const check = tradeCheck(client, digest, (now) => {
    moved();
    // Another account that signed in meanwhile hears nothing of it.
    if (!deps.api.signal?.aborted && input.canSubmit?.() !== false) settledToast(deps, input, digest, now, result.status === "pending");
  });
  // Blast can pay a fee the trader accepted: the server's answer counts, not the press.
  const payer = result.trade?.network_fee?.payer ?? (input.acceptFee ? "wallet" : "blast");
  deps.follow?.(check, wallet, payer === "blast", moved);
  return check;
}

/** What a reload has to know of a sent trade: what left the wallet and what comes in. */
function bothSides({ quote, coins }: TradeSendInput): SentTrade["coins"] {
  return [
    { side: "sell", coin: quote.in_coin, symbol: coins.in.symbol, amount: "" },
    { side: "buy", coin: quote.out_coin, symbol: coins.out.symbol, amount: "" },
  ];
}

/** Its end is known, so a reload has nothing to warn of. */
function forgetSent(wallet: string, result: TradeResult): void {
  const digest = result.status === "fee_required" ? null : result.trade?.digest;
  if (digest) clearSentTrade(wallet, { digest, coins: [] });
}

/** The coin a trade buys or sells: the side that is not its money. */
function tradedCoin(input: TradeSendInput) {
  const { side, in_coin, out_coin } = input.quote;
  return side === "buy" ? { coinType: out_coin, ...input.coins.out } : { coinType: in_coin, ...input.coins.in };
}

function tradeTitle(deps: TradeSendDependencies, input: TradeSendInput, result: Extract<TradeResult, { status: "traded" | "pending" }>): string {
  const { digest, side } = result.trade;
  const fill = result.status === "traded" ? tradedToast(result.trade, input.coins) : null;
  const { title, sub } = fill ?? sentToast();
  const id = digest === null ? undefined : tradeToastId(digest);
  const coin = tradedCoin(input);
  const words = fill ? { title, titleContent: createElement(TradeFill, { verb: fill.verb, first: fill.first, second: fill.second }) } : tradeWords(side, "pending", coin);
  try {
    if (id) deps.own?.(id, coin.coinType, side);
    deps.toast(words.title, {
      id,
      titleContent: words.titleContent,
      ...(sub === null ? {} : { sub }),
      transaction: { digest, status: fill ? "confirmed" : "pending", side, coin },
    });
  } catch { /* The submitted transaction remains successful or pending. */ }
  return title;
}

/** A trade that was only sent has settled: the same toast now says how it ended. One already reported as failed speaks up only if it landed. */
function settledToast(deps: TradeSendDependencies, input: TradeSendInput, digest: string, now: "confirmed" | "failed", announced: boolean) {
  const { side } = input.quote;
  const coin = tradedCoin(input);
  const shown = { id: tradeToastId(digest), transaction: { digest, status: "confirmed", side, coin } } as const;
  try {
    if (now === "confirmed") {
      const { title, titleContent } = tradeWords(side, "confirmed", coin);
      deps.own?.(shown.id, coin.coinType, side);
      deps.toast(title, { ...shown, titleContent });
      return;
    }
    dropOwnTrade(shown.id);
    if (announced) deps.toast("Trade failed on Sui", { ...shown, tone: "error", sub: "No coins were traded." });
    else deps.play({ kind: "error" });
  } catch { /* Feedback is best effort. */ }
}

function silentResult(result: TradeResult, client: ClientWithCoreApi, trackPending?: boolean): TradeSendResult {
  if (result.status === "fee_required") return result;
  if (result.status === "failed") return { status: "refused", code: result.code, message: result.message };
  const { digest } = result.trade;
  const recheck = trackPending && digest !== null ? () => readTradeSettlement(client, digest) : undefined;
  return settlementResult(result, result.status === "pending" ? sentToast().title : "Trade confirmed", recheck);
}

function settlementResult(result: Extract<TradeResult, { status: "traded" | "pending" }>, title: string, recheck?: () => Promise<TradeSettlement>): TradeSendResult {
  const { digest } = result.trade;
  if (result.status === "traded") return { status: "traded", title, digest, filled: result.trade.amount_out_filled };
  return { status: "pending", title, digest, ...(recheck ? { recheck } : {}) };
}
