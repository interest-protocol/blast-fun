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
import type { TradeResult, readBuiltBytes as ReadBuiltBytes, runTrade as RunTrade } from "../trades/trade-flow";
import { leaveOpenTrade, refuseRepeat } from "#web/components/launchpad/trade/open-trade.ts";
import { boundsOf, sentTradeCheck } from "./sent-trade-check";
import { isBase } from "./trade-ticket.ts";
import { clearSentTrade, saveSentTrade, sentTrades, type SentTrade } from "./sent-trades";
import type { TradeAsked, TradeLook, TradeSendInput, TradeSendResult } from "./trade-kit";
import { NOBODY_KNOWS } from "./trade-settlement";
import { normalizeStructTag } from "@mysten/sui/utils";
import { SOCIAL_TRADE_BASE_COINS, tradeMaxFee, type SocialTrade, type TradeFeeRequired } from "@blast/core/web/contracts/trades.ts";
import { sameCoinType } from "../coins/pay-route";
import { amtExact, exactAtoms, ZERO_EXACT } from "@blast/core/web/exact-amount.ts";
import { tradeBalanceMessage } from "./trade-balance";
import { dropOwnTrade, tradeToastId } from "../app-home/own-trades";
import { tradeWords } from "../app-home/trade-receipt-toast";
import { paidText, sentToast, tradedToast } from "./trade-result";
import { inStep, inTurn, NotSent } from "./trade-turns.ts";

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
  flow: () => Promise<Readonly<{ runTrade: typeof RunTrade; readBuiltBytes: typeof ReadBuiltBytes }>>;
  /** A fresh UUID v4 per trade the person asked for. */
  key: () => string;
  play: (cue: Readonly<{ kind: "error" }>) => void;
  toast: (title: string, options?: ToastOptions) => void;
  /** The trade is on screen, so the live tape leaves it out (`own-trades.ts`). */
  own?: (receiptId: string, coinType: string, side: "buy" | "sell") => void;
  /** The balances moved (or may have): every balance reads again. */
  moved: () => void;
  /** Keeps checking a trade that was sent and has not settled yet. */
  follow?: (check: () => Promise<TradeLook>) => void;
}>;

function signerForTrade(wallet: TradeWallet | null, deps: TradeSendDependencies, expectedAddress?: string) {
  if (expectedAddress !== undefined && wallet?.address !== expectedAddress) return null;
  return blastWalletSigner(wallet, deps.embedded, deps.walletSigner);
}

function walletFeeOffer(result: TradeFeeRequired, available: bigint | null, input: TradeSendInput, refuse: Refuse): TradeSendResult {
  const { quote, coins } = input;
  if (available === null) return refuse("balance_unavailable", diagnosticMessage("Your native SUI balance could not be checked. Refresh your wallet and try again.", { code: "balance_unavailable" }));
  const sui = SOCIAL_TRADE_BASE_COINS.sui;
  const budget = BigInt(tradeMaxFee(result));
  const required = budget + (normalizeStructTag(quote.in_coin) === sui ? BigInt(quote.amount_in!) : 0n);
  if (available >= required) return result;
  const message = tradeBalanceMessage({ reason: "gas", coin_type: sui, required_atoms: required.toString(), available_atoms: available.toString() }, coins.in.symbol, coins.in.decimals);
  return { ...result, payable: false, message: `Blast can’t pay the network fee right now. ${message}` };
}

type SentBounds = Pick<SentTrade, "objects" | "lastEpoch">;

type Refuse = (code: string | null, message: string) => TradeSendResult;

export async function sendTrade(deps: TradeSendDependencies, input: TradeSendInput): Promise<TradeSendResult> {
  const refuse: Refuse = (code, message) => {
    if (code !== "rejected") deps.play({ kind: "error" });
    return { status: "refused", code, message };
  };
  const wallet = await inStep(deps.wallet).catch(() => null);
  const signer = signerForTrade(wallet, deps, input.walletAddress);
  if (signer === null) return refuse("signer-unavailable", diagnosticMessage(WALLET_NOT_READY, { code: "signer-unavailable" }));
  const spends = input.maxFeeMist ? [input.quote.in_coin, SOCIAL_TRADE_BASE_COINS.sui] : [input.quote.in_coin];
  try {
    return await inTurn(signer.address, spends, () => sendInTurn(deps, input, signer, refuse));
  } catch (error) {
    if (error instanceof NotSent) return refuse("not_sent", diagnosticMessage(error.message, { code: "not_sent" }));
    throw error;
  }
}

async function sendInTurn(deps: TradeSendDependencies, input: TradeSendInput, signer: SponsoredSigner, refuse: Refuse): Promise<TradeSendResult> {
  const { quote, coins } = input;
  if (quote.quote_id === null || quote.amount_in === null || quote.min_out === null) return refuse("quote_expired", diagnosticMessage("The quote expired. Refresh it and retry.", { code: "quote_expired" }));
  const { runTrade, readBuiltBytes } = await deps.flow();
  const client = deps.client();
  // Another wallet of the account ends a trade that was not sent yet. One that was sent still says how it ended.
  const canSubmit = () => input.canSubmit?.() !== false && deps.stillActive(signer.address);
  const coin = tradedCoin(input);
  const key = input.idempotencyKey ?? deps.key();
  const asked = input.asked ?? { coin: coin.coinType, side: quote.side, word: quote.side, beside: [] };
  let sent: SentTrade | null = null;
  /** Kept before it goes out, so a reload and the coin's other forms know of it. */
  const keep = (digest: string, sponsored: boolean, bounds: SentBounds) => {
    sent = {
      digest, sentAt: Date.now(), sponsored, ...bounds, also: otherForms(input, asked),
      coins: [{ side: quote.side, coin: coin.coinType, symbol: coin.symbol, iconUrl: coin.iconUrl, amount: quote.side === "buy" ? paidText(quote.amount_in!, coins.in) : "" }],
    };
    saveSentTrade(signer.address, sent, key);
    return sent;
  };
  const result = await runTrade(
    {
      api: deps.api, client, signer, onPhase: input.onPhase, canSubmit,
      checkOpen: () => refuseRepeat({ coin: asked.coin, address: signer.address }, asked.side, asked.beside, asked.word),
      onSending: (trade, bytes) => void keep(trade.digest, trade.network_fee?.payer === "blast", boundsOf(bytes)),
    },
    {
      quoteId: quote.quote_id,
      amountIn: quote.amount_in,
      minOut: quote.min_out,
      idempotencyKey: key,
      maxFeeMist: input.maxFeeMist,
      inSymbol: coins.in.symbol,
      inDecimals: coins.in.decimals,
    },
  );
  // The digest the server gives a trade that was sent before, by an earlier press of the same quote.
  if (result.status === "pending" && result.trade.digest !== null) sent ??= keep(result.trade.digest, result.trade.network_fee?.payer === "blast", boundsOfSent(result.trade, signer.address, readBuiltBytes));
  if (sent) {
    if (result.status === "pending") leaveOpenTrade(sent.digest);
    else clearSentTrade(signer.address, sent, result.status === "traded" ? "confirmed" : "failed");
  }
  if (deps.api.signal?.aborted || input.canSubmit?.() === false) return silentResult(result);
  if (result.status === "fee_required") return walletFeeOffer(result, await inStep(() => deps.suiBalance(signer.address)).catch(() => null), input, refuse);
  // Filled, refused or sent, a log row was written and the balances may have moved.
  const moved = () => quietly(() => deps.moved(), undefined);
  moved();
  if (result.status === "failed") return refuse(result.code, result.message);
  // Read while the trade was on its way, a balance can still be the old one: it is read again once the trade settles.
  if (result.status === "pending" && sent) {
    const { digest } = sent as SentTrade;
    quietly(() => deps.follow?.(sentTradeCheck(client, signer.address, sent!, (now) => {
      moved();
      settledToast(deps, input, digest, now);
    })), undefined);
  }
  return settlementResult(result, quietly(() => tradeTitle(deps, input, result), sentToast().title));
}

/**
 * The server gives the bytes back for as long as the trade may still be sent. Those of any other transaction say nothing
 * about this one: what the press that sent it kept stays then.
 */
function boundsOfSent(trade: Pick<SocialTrade, "digest" | "transaction_bytes">, sender: string, read: typeof ReadBuiltBytes): SentBounds {
  const bytes = trade.transaction_bytes === null ? null : read(trade.transaction_bytes, trade, sender);
  if (bytes !== null) return boundsOf(bytes);
  const { objects = [], lastEpoch } = sentTrades(sender).find(({ digest }) => digest === trade.digest) ?? {};
  return { objects, lastEpoch };
}

/** What the trader is shown cannot change how the trade ended. */
function quietly<Shown>(show: () => Shown, otherwise: Shown): Shown {
  try {
    return show();
  } catch {
    return otherwise;
  }
}

/** Where else the trade could be repeated: the form that asked for it, and, when neither coin is only its money, the other coin's. */
function otherForms({ quote }: TradeSendInput, asked: TradeAsked): NonNullable<SentTrade["also"]> {
  const alike = isBase(quote.in_coin) === isBase(quote.out_coin);
  return ([{ side: "buy", coin: quote.out_coin }, { side: "sell", coin: quote.in_coin }] as const)
    .filter(({ side, coin }) => side !== quote.side && (alike || (asked.side === side && sameCoinType(asked.coin, coin))));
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

/** A trade that was only sent has settled: the same toast now says how it ended. */
function settledToast(deps: TradeSendDependencies, input: TradeSendInput, digest: string, now: Exclude<TradeLook, "pending">) {
  const { side } = input.quote;
  const coin = tradedCoin(input);
  const shown = { id: tradeToastId(digest), transaction: { digest, status: "confirmed", side, coin } } as const;
  try {
    if (now === "confirmed") {
      // Another one may be on its way by now, so it says which one this was.
      const { quote: { amount_in }, coins } = input;
      const { title, titleContent } = tradeWords(side, "confirmed", coin, side === "buy" ? { paid: paidText(amount_in!, coins.in) } : { amount: amtExact(exactAtoms(amount_in, coins.in.decimals) ?? ZERO_EXACT) });
      deps.own?.(shown.id, coin.coinType, side);
      deps.toast(title, { ...shown, titleContent });
      return;
    }
    dropOwnTrade(shown.id);
    if (now === "failed") deps.toast("Trade failed on Sui", { ...shown, tone: "error", sub: "No coins were traded." });
    // Sui does not know it, so there is no link.
    else deps.toast(`${coin.symbol}: ${NOBODY_KNOWS.message}`, { id: shown.id, tone: "neutral" });
  } catch { /* Feedback is best effort. */ }
}

function silentResult(result: TradeResult): TradeSendResult {
  if (result.status === "fee_required") return result;
  if (result.status === "failed") return { status: "refused", code: result.code, message: result.message };
  return settlementResult(result, result.status === "pending" ? sentToast().title : "Trade confirmed");
}

function settlementResult(result: Extract<TradeResult, { status: "traded" | "pending" }>, title: string): TradeSendResult {
  const { digest } = result.trade;
  return result.status === "traded" ? { status: "traded", title, digest, filled: result.trade.amount_out_filled } : { status: "pending", title, digest };
}
