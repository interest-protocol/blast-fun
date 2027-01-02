"use client";
import type { TradeAsked, TradeKit } from "../trade/trade-kit.ts";
import { checkingLast, lastMayLand, maxFeeText, repeatQuestion, walletFeeAsk, type TradeWord } from "../trade/trade-settlement.ts";
import type { Press } from "../trade/trade-press.ts";
import { usePress } from "../trade/use-trade-press.ts";
import { leavePress, sentByPress } from "../trade/sent-trades.ts";
import { endOfTrade, mayRepeat, onOpenTrade, openSide, type TradeEnd } from "#web/components/launchpad/trade/open-trade.ts";
import { useOpenTrade, type LastTrade } from "#web/components/launchpad/trade/use-open-trade.ts";
import { useTradeSideRequest, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { quoteRows, type QuoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { CoinTradeCard, SlippageChoices, TradeBalance, TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { TicketForm, type TicketFormProps } from "#web/components/blast-ui/blocks/coin/TicketForm.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { focusAfterDelay } from "#web/lib/deferred-focus.ts";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { instantFeedback } from "#web/components/blast-ui/feedback-motion.ts";
import { EASE_OUT, T2 } from "#web/components/blast-ui/motion-tokens.ts";
import type { ActionBlock, MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { TransactionForm, type FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage, publicErrorCopy, publicErrorMessage } from "#web/lib/errors.ts";
import { isOffered, sealRefusalLine } from "../trades/trade-quote-view";

import clsx from "clsx";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";

import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS, tradeMaxFee, type SocialTradeQuote, type TradeFeeRequired } from "@blast/core/web/contracts/trades.ts";

import { amountWith, type WalletCoinView } from "./coin-model";
import styles from "./coins.module.css";
import { CoinChip } from "./CoinChip";
import { FlipIcon } from "#web/components/blast-ui/Icons.tsx";
import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { sideInFocus, flipLabel, sideWords } from "./swap-side-words.ts";
import { quoteDiagnostic, canTrade, coinQuoteFacts, coinQuoteFees, dollarCoin, flippedField, HIGH_IMPACT, payoutRows, progressVerb, quoteWithUsd, spentText, swapCta, swapPanels, swapPayoutWarning, swapQuoteRequest, tradeAction, tradeTitle, type Review, type SwapWalletFee } from "./swap-model";
import { useQuoteUsd } from "../prices/use-quote-usd.ts";
import { useTradeQuoteQuery } from "../trade/trade-quote-query.ts";
import { tradeQuoteReader, type TradeQuoteRequester } from "../trades/trades-client.ts";
import { estimateReads, usdPriceText, type TradeRouteFinder } from "../trade/trade-estimate.ts";
import { TRADE_QUOTE_SERVER_REFRESH_MS, TRADE_QUOTE_SHOWN_REFRESH_MS, tradeRequestKey, type TradeQuoteSnapshot } from "../trade/trade-quotes.ts";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { EMPTY_TRADE_AMOUNT, parseAtoms, selectedSellPreset, sellPresetAmount, tradeSide, typedAmount, typedProblem, BALANCE_FAILED, WAITING, type TradeAmount } from "../trade/trade-ticket.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { refreshWalletCoinBalance, useWalletCoinBalance } from "./use-wallet-coin-balance";
import { usePublishHeldBalance } from "#web/components/launchpad/trade/held-balance.tsx";
import { sameCoin } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { useTicketMarket } from "#web/components/launchpad/trade/orders/order-store.ts";
import { useOrderTabs } from "#web/components/launchpad/trade/orders/OrderModeTabs.tsx";
import { OrderHost } from "#web/components/launchpad/trade/orders/OrderHost.tsx";
import { useSwapWalletFunding, useWalletFundingSwitch } from "./WalletFundingSwitch";

/** What the sheet asks its host to trade: the quote the button showed, pinned (R3-31). */
export type TradeAsk = Readonly<{
  quote: SocialTradeQuote;
  inCoin: WalletCoinView;
  outCoin: WalletCoinView;
  /** One per press that is sent. */
  idempotencyKey: string;
  /** The most the person agreed to pay from the wallet's SUI for the network fee (`tradeMaxFee` of `fee_required`), or null. */
  maxFeeMist: string | null;
  /** How the form looks for a trade this one could repeat, and the open ones the person was asked about first. */
  asked?: TradeAsked;
}>;

/**
 * How a trade ended, for the sheet. `traded` settles on the button before
 * resetting the amounts; `pending` was sent, or may have been, and the browser keeps it as `digest` until its own result
 * is known (`open-trade.ts`); `fee_required` asks the person to pay the fee themselves; `failed` keeps a readable alert
 * until the amount changes. Nothing of `fee_required` or `failed` is on its way.
 */
export type TradeOutcome =
  | Readonly<{ status: "traded" }>
  | Readonly<{ status: "pending"; digest: string | null }>
  | TradeFeeRequired
  | Readonly<{ status: "failed"; message: string; code: string | null }>;

/** The coins sheet's trading capabilities, from its host (`CoinsHost`) or a fixture. */
export type CoinSheetTrading = Readonly<{
  /** A visitor sees `Sign in to trade`; the press opens the sign-in sheet. */
  signedIn: boolean;
  sessionPending?: boolean;
  balanceKnown?: boolean;
  /** The authenticated signer address, or null while the host resolves it. Standalone fixtures can supply their balances directly. */
  walletAddress?: string | null;
  onSignIn: () => void;
  /** R3-30's quote route, through the shared session helper: the sealed quote requested on press. */
  requestQuote: TradeQuoteRequester;
  /** The browser's route for the estimate shown while typing (`trade-estimate.ts`); without one, the estimate is the server's quote, shown only. */
  findRoute?: TradeRouteFinder;
  /** The picker's coins a trade can name (`GET /api/social/trades/coins`), as sheet coins; null when the read failed. */
  listCoins: (query: string | null, signal: AbortSignal, cursor?: string | null) => Promise<readonly WalletCoinView[] | import("./coin-model").WalletCoinCatalogPage | null>;
  /** R3-31's trade: build, sign, execute, settle. */
  trade: (ask: TradeAsk) => Promise<TradeOutcome>;
  /** Looks for the wallet's open trades of a coin (`TradeKit`). */
  look?: TradeKit["look"];
}>;

const newKey = () => crypto.randomUUID();
/** "Successful" holds on the button at least this long (MA-8), so it can be read before the form resets. */
export const SWAP_SUCCESS_MS = 4_000;

/** What a button that is off without a reason waits for, read out. */
function waitWords(sessionPending: boolean | undefined, balancePending: boolean): string {
  if (sessionPending) return WAITING.session;
  return balancePending ? WAITING.balance : WAITING.price;
}
const offeredNow = (quote: SocialTradeQuote) => isOffered(quote, Date.now());

const SWAP_FAILED = "Swap failed on Sui. No swap was made.";
const BLAST_CANT_PAY = "Blast can’t pay the network fee right now. Nothing was sent.";
const PRICE_CHANGED_LINE = "The price changed before sending. Nothing was sent.";
/** Another trade of the coin ended or went out while this one waited for its price. */
export const PRESS_AGAIN = "Not sent, press again.";
/** A trader opened over a coin page's ticket while a press waited for its price: a price is agreed to in sight of it. */
const coveredLine = (word: TradeWord) => { const name = word[0]!.toUpperCase() + word.slice(1); return `${name} not sent. Press ${name} again to send it.`; };
/** A press whose sealed quote could not be asked (busy, offline): nothing is asked again until the next press. */
export const SEAL_FAILED_LINE = "The price could not be confirmed. Nothing was sent. Press to try again.";

/** The estimate is kept fresh while it is on screen (never while the tab is hidden). */
const ESTIMATE_POLICY = { shownRefreshMs: TRADE_QUOTE_SHOWN_REFRESH_MS, serverRefreshMs: TRADE_QUOTE_SERVER_REFRESH_MS } as const;

function activeQuoteRequest(active: boolean, inCoin: WalletCoinView, outCoin: WalletCoinView, atoms: bigint | null) {
  if (!active || !canTrade(inCoin) || !canTrade(outCoin)) return null;
  return swapQuoteRequest(inCoin, outCoin, atoms);
}

/** What the last press came to, kept for its amount. Nothing of it is on its way, so the trader may press again. `cancelled`: a no in the wallet or a fee to agree to, a calm status. */
type Failure = Readonly<{ key: string | null; message: string; cancelled?: boolean }>;

function useSheetSwapFunding({ trading, inCoin, outCoin, atoms, enabled, locked, waiting, surface }: Readonly<{
  trading: CoinSheetTrading;
  inCoin: WalletCoinView;
  outCoin: WalletCoinView;
  atoms: bigint | null;
  enabled: boolean;
  locked: boolean;
  waiting: boolean;
  surface?: string;
}>) {
  const shortage = atoms !== null && atoms > inCoin.atoms;
  const check = enabled && !locked && !waiting && !!surface && trading.signedIn
    && !trading.sessionPending && shortage && canTrade(inCoin) && canTrade(outCoin);
  return useSwapWalletFunding(trading.walletAddress, inCoin.coinType, atoms, check);
}

function sheetWalletSwitch(surface: string | undefined, inCoin: WalletCoinView, outCoin: WalletCoinView, atoms: bigint | null,
  focus: string | null, detail: boolean, slippageBps: number | undefined, check: ReturnType<typeof useSheetSwapFunding>) {
  if (!surface) return null;
  return {
    reason: `Not enough ${inCoin.symbol}`, funding: check.funding, qualifies: check.qualifies, surface,
    draft: atoms === null ? null : {
      screen: { kind: "trade" as const, key: inCoin.key, out: outCoin.key, ...(focus ? { focus } : {}) },
      coins: [inCoin, outCoin],
      amount: groupDigits(exactText({ n: atoms, scale: inCoin.decimals })),
      detail, slippageBps,
    },
  };
}

/** The wallet holds less than the amount: the button says so, or offers another wallet that holds enough. */
function isPayShort(cta: ReturnType<typeof swapCta>, { canSwitch }: ReturnType<typeof useSheetSwapFunding>): boolean {
  return canSwitch || cta.block?.short === true;
}

/** What another of the account's wallets holds of a coin this one is short of. */
function otherWalletRow(coin: WalletCoinView, hidden: boolean, check: ReturnType<typeof useSheetSwapFunding>): FormFact[] {
  const { funding, canSwitch } = check;
  if (!funding.funds || hidden || canSwitch) return [];
  const amount = groupDigits(exactText({ n: funding.funds.atoms, scale: coin.decimals }));
  return [{ label: `In ${funding.name}`, value: amountWith(amount, coin.symbol), pin: true }];
}

function useSuccessFocus(successful: boolean, active: boolean, scope: RefObject<HTMLDivElement | null>, inputRef: RefObject<HTMLInputElement | null>) {
  const wasSuccessful = useRef(false);
  useEffect(() => {
    if (wasSuccessful.current && !successful && active && (document.activeElement === document.body || document.activeElement === scope.current?.querySelector("[data-trade]"))) {
      inputRef.current?.focus({ preventScroll: true });
    }
    wasSuccessful.current = successful;
  }, [successful, active, scope, inputRef]);
}

/** Each flip carries on the previous rotation, with reduced motion respected. */
function useSwapFlipMotion(flips: number, scope: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    if (flips === 0 || !scope.current) return;
    // The icon turns, not the button: the button now holds a word, and a turned button draws it upside down.
    const icon = scope.current.querySelector<HTMLElement>("[data-flip-icon]");
    if (icon) icon.style.transform = `rotate(${flips * 180}deg)`;
    if (instantFeedback()) return;
    const panels = scope.current.querySelectorAll<HTMLDivElement>("[data-panel]");
    const animations = Array.from(panels, (panel, index) => panel.animate?.([
      { opacity: 0.6, transform: `translateY(${index ? -4 : 4}px)` },
      { opacity: 1, transform: "translateY(0px)" },
    ], { duration: T2, easing: EASE_OUT }));
    return () => animations.forEach((animation) => animation?.cancel());
  }, [flips, scope]);
}

/** Quote presentation is derived once, keeping fee consent and failures tied to their amount. */
function swapDisplay({ inLine, outLine, inCoin, outCoin, snapshot, hidden, form, press, failure, walletFee, slippageBps }: Readonly<{
  inLine: ShownBalance; outLine: ShownBalance;
  inCoin: WalletCoinView; outCoin: WalletCoinView; snapshot: TradeQuoteSnapshot; hidden: boolean;
  form: string | null; press: Press | null; failure: Failure | null;
  walletFee: SwapWalletFee; slippageBps?: number;
}>) {
  const quoteError = quoteDiagnostic(snapshot);
  const panels = swapPanels({ inCoin: inLine.coin, outCoin: outLine.coin, snapshot, hidden, balanceKnown: inLine.known, outBalanceKnown: outLine.known });
  const { quote } = snapshot;
  const maxFeeMist = press?.maxFeeMist ?? null;
  const effectiveWalletFee = maxFeeMist === null ? walletFee : "wallet";
  const shownFailure = failure?.key === form ? failure : null;
  const priced = coinQuoteFacts({ inCoin, outCoin, quote, walletFee: effectiveWalletFee, slippageBps: slippageBps ?? SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS });
  const facts = maxFeeMist === null || priced.networkHeld ? priced : { ...priced, network: maxFeeText(maxFeeMist) };
  const rateState: "failed" | "asking" | "live" = quoteError !== null ? "failed" : quote === null && snapshot.loading ? "asking" : "live";
  const routeReason = quote?.unavailable_reason;
  const routeError = routeReason === "no_pool" || routeReason === "pool_unavailable"
    ? diagnosticMessage(publicErrorCopy(routeReason), { code: routeReason })
    : null;
  return { panels, quote, quoteError, shownFailure, facts, rateState, routeError };
}

/** The quote the form asks for, and its key: the wallet, the coins, the amount and the slippage. */
function swapRequest({ active, inCoin, outCoin, atoms, walletAddress, slippageBps }: Readonly<{
  active: boolean; inCoin: WalletCoinView; outCoin: WalletCoinView; atoms: bigint | null; walletAddress: string | null | undefined; slippageBps?: number;
}>) {
  const asked = activeQuoteRequest(active, inCoin, outCoin, atoms);
  const request = asked && slippageBps !== undefined ? { ...asked, slippage_bps: slippageBps } : asked;
  const question = tradeRequestKey(request);
  // A press and a failure belong to the wallet they came from, not to the next one.
  return { request, key: question === null ? null : `${walletAddress}:${question}` };
}

/** The amount as typed: 10 changed to 10.0 is another trade. */
const typedKey = (key: string | null, { typed }: TradeAmount) => key === null ? null : JSON.stringify([key, typed]);

/** What a press is about; null while the form is closed. The trades that may still go through are part of it. */
const pressTerms = (active: boolean, form: string | null, last: LastTrade | null) => active ? JSON.stringify([form, last]) : null;

/** The form a press was made on. */
function formOf({ terms }: Press): string | null {
  const parts: unknown = JSON.parse(terms);
  return Array.isArray(parts) && typeof parts[0] === "string" ? parts[0] : null;
}

/** Whether a press is about this amount, these coins and this wallet, whatever other trades there were. */
const pressedOn = (form: string | null, { terms }: Press) => form !== null && terms.startsWith(JSON.stringify([form]).slice(0, -1));

/** Hold the estimate while a press requests its sealed quote for the same amount. */
function useSwapQuotes({ active, inCoin, outCoin, request, seal, locked, ordering, trading }: Readonly<{
  active: boolean;
  inCoin: WalletCoinView;
  outCoin: WalletCoinView;
  request: ReturnType<typeof swapRequest>["request"];
  /** The press whose exact price is asked for. */
  seal: Press | null;
  locked: boolean;
  ordering: boolean;
  trading: CoinSheetTrading;
}>) {
  const serverQuote = tradeQuoteReader(trading.requestQuote);
  const estimate = useTradeQuoteQuery({
    ...estimateReads(trading.findRoute, [inCoin, outCoin], serverQuote),
    request,
    held: locked || ordering || seal !== null,
    active,
    scope: "estimate",
    policy: ESTIMATE_POLICY,
    watch: [inCoin, outCoin].flatMap(({ coinType, presale }) => presale ? [coinType, presale.presaleId] : [coinType]),
  });
  // Per mount, so a press never joins a sealed quote cached by an earlier mount of the sheet.
  const [mount] = useState(newKey);
  const sealed = useTradeQuoteQuery({ read: serverQuote, request: seal === null ? null : request, now: true, held: true, active, scope: `seal:${mount}:${seal?.id ?? 0}` });
  // An estimate already on its way when the press began must not move the price pressed on.
  const [pressed, setPressed] = useState<Readonly<{ id: number; estimate: typeof estimate }> | null>(null);
  if (seal !== null && pressed?.id !== seal.id) setPressed({ id: seal.id, estimate });
  const held = seal !== null && pressed?.id === seal.id ? pressed.estimate : estimate;
  // Show the sealed answer until the press ends or the amount changes.
  const live = seal !== null && (sealed.quote !== null || sealed.error !== null) ? sealed : held;
  return { estimate, sealed, live };
}

/**
 * The payout warning to show. Once the sealed quote asks about a new one, the press keeps that question:
 * a display price that later changes or goes missing must not answer it for the user.
 */
function usePayoutWarning(seal: Press | null, answered: boolean, quote: SocialTradeQuote | null, locked: boolean) {
  const [kept, setKept] = useState<Readonly<{ id: number; warning: string }> | null>(null);
  const live = locked ? null : swapPayoutWarning(quote);
  const asked = !locked && seal !== null && kept?.id === seal.id ? kept.warning : null;
  if (seal !== null && answered && asked === null && live !== null && live !== seal.warning) setKept({ id: seal.id, warning: live });
  return { warning: live ?? asked, asked };
}

/** The second look a press asks for when the sealed quote is worse than the one pressed on, in the button's words. */
function swapReview(seal: Press | null, quote: SocialTradeQuote | null, cta: ReturnType<typeof swapCta>, asked: string | null, word: TradeWord): Review | null {
  const confirm = `Confirm ${word}`;
  if (seal === null || quote?.min_out == null || !cta.enabled || cta.action !== "trade") return null;
  if (BigInt(quote.min_out) < seal.minOut) return { why: "Price changed", verb: `Price changed. ${confirm}`, priceChanged: true, sealed: true };
  if (asked === null) return null;
  const why = asked === HIGH_IMPACT ? HIGH_IMPACT : "Low payout";
  return { why, verb: `${why}. ${confirm}`, priceChanged: false, sealed: true };
}

/** What a side's balance line shows: the coin with its number, if there is one to show. Display only; spending reads `useSwapInputBalance`. */
type ShownBalance = Readonly<{ coin: WalletCoinView; known: boolean }>;

/** The number on screen: the fresh one, else the last one while it is read again. */
function shownAtoms(read: ReturnType<typeof useWalletCoinBalance>): bigint | undefined {
  if (read.status === "ready") return read.atoms;
  return read.status === "loading" ? read.lastAtoms : undefined;
}

/** One side's balance, read the same way for both coins. */
function useSwapSideBalance(trading: CoinSheetTrading, coin: WalletCoinView, active: boolean) {
  const read = useWalletCoinBalance(trading.walletAddress, coin.coinType, active && trading.signedIn && !trading.sessionPending);
  const held = shownAtoms(read);
  usePublishHeldBalance(coin.coinType, read.status === "ready" ? read.atoms : null, trading.walletAddress);
  let line: ShownBalance = { coin, known: false };
  if (trading.walletAddress === undefined) line = { coin, known: trading.balanceKnown ?? trading.signedIn };
  else if (held !== undefined) line = { coin: { ...coin, atoms: held }, known: true };
  return { read, line };
}

function useSwapInputBalance(trading: CoinSheetTrading, selectedCoin: WalletCoinView, field: TradeAmount, active: boolean) {
  const queries = useAppQueryClient();
  const walletAddress = trading.walletAddress;
  const usesExactBalance = walletAddress !== undefined;
  const { read: walletBalance, line } = useSwapSideBalance(trading, selectedCoin, active);
  const known = usesExactBalance ? walletBalance.status === "ready" : trading.balanceKnown ?? trading.signedIn;
  const inCoin = walletBalance.status === "ready" ? { ...selectedCoin, atoms: walletBalance.atoms } : selectedCoin;
  const status = walletBalance.status;
  const retry = status === "unavailable" ? walletBalance.retry : null;
  const refresh = (coinType?: string) => {
    if (walletAddress) void refreshWalletCoinBalance(queries, walletAddress, coinType ?? inCoin.coinType);
  };
  return { inCoin, line, balanceKnown: known, usesExactBalance, balanceStatus: status, atoms: parseAtoms(field.typed, inCoin.decimals), problem: typedProblem(field.typed, inCoin.decimals), retryBalance: retry, refreshBalance: refresh };
}

/**
 * A coin's dollar price, to fill the values a quote came without: its own, else the app's price read,
 * which is null while old or unknown. Only a coin with no price of its own is asked about.
 */
function useSwapSidePrice(coin: WalletCoinView, active: boolean) {
  const market = useQuoteUsd(active && coin.price === null ? coin.coinType : null);
  return { coinType: coin.coinType, decimals: coin.decimals, usdPrice: usdPriceText(coin.price) ?? market };
}

function swapBalancePending(trading: CoinSheetTrading, active: boolean, { usesExactBalance, balanceStatus }: ReturnType<typeof useSwapInputBalance>): boolean {
  return usesExactBalance && active && (trading.sessionPending === true || balanceStatus === "loading");
}

/** Why a press that was waiting for its quote ended without a trade. */
function unsentLine({ block }: ReturnType<typeof swapCta>): string {
  return block ? `${block.reason}. Nothing was sent.` : PRICE_CHANGED_LINE;
}

function swapButton(cta: ReturnType<typeof swapCta>, title: string, balancePending: boolean, review: Review | null) {
  if (balancePending) return { ...cta, label: title, enabled: false, block: undefined };
  return review ? { ...cta, label: review.verb } : cta;
}

/** What the form does, in its own words: the coin it buys or sells, and where a trade it could repeat is kept. A plain swap goes by its pair (`tradeSide`). */
function formTrade(inCoin: WalletCoinView, outCoin: WalletCoinView, focus: string | null) {
  const action = tradeAction(inCoin, outCoin, focus);
  const side = action === "trade" ? tradeSide(inCoin.coinType, outCoin.coinType) : action;
  return { side, coin: (side === "buy" ? outCoin : inCoin).coinType, word: action === "trade" ? "swap" as const : action };
}

/** An error after the press says nothing about a trade that went out: only its record does. */
function brokenTrade(error: unknown, key: string, { coin, address }: Readonly<{ coin: string; address: string | null }>): TradeOutcome {
  const digest = sentByPress(key);
  if (!digest) return { status: "failed", code: "not_sent", message: publicErrorMessage(error, "This trade could not be sent. Nothing was sent. Try again.", "not_sent") };
  const end = address === null ? null : endOfTrade({ coin, address }, digest);
  if (end === "confirmed") return { status: "traded" };
  return end === "failed" ? { status: "failed", code: "execution_failed", message: SWAP_FAILED } : { status: "pending", digest };
}

function useLastTrade({ walletAddress, look }: CoinSheetTrading, coin: string, active: boolean) {
  return useOpenTrade({ coin, wallet: { address: walletAddress ?? null }, here: active, look: (address) => look?.({ coin, address }), onOver() {} });
}

/** One press answers both: that it may be the second one, and what turned worse. */
const askedTwice = (ready: boolean, question: string | null, review: Review | null): Review | null =>
  !ready || question === null ? review : { priceChanged: false, sealed: false, ...review, verb: question, repeats: true };

/** What the form says of a trade that may still go through, and what the button asks before another one. */
function repeatWords(last: LastTrade | null, side: "buy" | "sell", press: Press | null, action: TradeWord) {
  const word = (one: "buy" | "sell") => action === "swap" ? action : one;
  if (last?.now === "checking") return { checking: checkingLast(word(last.side)), notice: null, question: null };
  if (!last || press?.at === "sending") return { checking: null, notice: null, question: null };
  return { checking: null, notice: lastMayLand(word(openSide(last, side))), question: mayRepeat(last, side) && press !== null ? repeatQuestion(word(side)) : null };
}

/** The form's own trade while it waits for its result. `over`: it is known. Once the form is free, the toast says it. */
function useSentTrade(place: Readonly<{ coin: string; address: string | null }>, last: LastTrade | null, over: (end: TradeEnd) => void) {
  const [sent, setSent] = useState<Readonly<{ digest: string; coin: string; address: string }> | null>(null);
  const end = useSyncExternalStore(onOpenTrade, () => sent && endOfTrade(sent, sent.digest), () => null);
  const free = last?.now === "unsure";
  if (sent !== null && free) setSent(null);
  const finish = useEffectEvent((how: TradeEnd) => {
    setSent(null);
    over(how);
  });
  useEffect(() => {
    if (end === null) return;
    let current = true;
    queueMicrotask(() => { if (current) finish(end); });
    return () => { current = false; };
  }, [end]);
  return (digest: string | null) => {
    const { coin, address } = place;
    if (digest !== null && address !== null) setSent({ digest, coin, address });
  };
}

function useConfirmedReset(successful: boolean, active: boolean, docked: boolean, clearDraft: () => void) {
  const reset = useEffectEvent(clearDraft);
  useEffect(() => {
    if (!successful) return;
    if (!active) {
      if (docked) reset();
      return;
    }
    const timer = setTimeout(() => reset(), SWAP_SUCCESS_MS);
    return () => clearTimeout(timer);
  }, [successful, active, docked]);
}

function useDockSide(locked: boolean, dock: SwapFormProps["dock"], select: (side: TradeSideRequest["side"]) => void) {
  // A press while a swap settles must still be handled after the form unlocks.
  useTradeSideRequest(locked ? null : select, dock?.applied);
}

/** After a swap the form keeps the quote it was made on. */
function confirmedSnapshot<Live extends Readonly<{ quote: SocialTradeQuote | null; loading: boolean; error: unknown }>>(live: Live, confirmed: SocialTradeQuote | null) {
  return confirmed === null ? live : { ...live, quote: confirmed, loading: false, error: null };
}

/** The line above the button: what is wrong first, then what the last trade may still do. `silent`: the button offers another wallet instead. */
function formSays(silent: boolean, failure: Failure | null, quoteError: string | null, notice: string | null): Readonly<{ quoteError: string | null; cancelled: boolean }> {
  if (silent) return { quoteError: null, cancelled: false };
  if (failure) return { quoteError: failure.message, cancelled: failure.cancelled === true };
  return quoteError === null ? { quoteError: notice, cancelled: notice !== null } : { quoteError, cancelled: false };
}

export function useSwapFormControls({
  active,
  inCoin: selectedCoin,
  outCoin,
  field,
  onField,
  detail,
  onDetail,
  focus = null,
  onFlip,
  onPick,
  trading,
  walletFee,
  hidden,
  focusAmount = true,
  persistent = false,
  dock,
  draftSurface,
  slippageBps,
  payUnknown,
  ordering = false,
}: Readonly<{
  active: boolean;
  /** Limit or DCA stands in the market trade's place, so its estimate is not kept fresh. */
  ordering?: boolean;
  persistent?: boolean;
  dock?: Readonly<{ applied: RefObject<TradeSideRequest | null>; restore: (side: TradeSideRequest["side"]) => void }>;
  inCoin: WalletCoinView;
  outCoin: WalletCoinView;
  /** `inCoin` only stands in for the coin that pays while the wallet is read: an amount typed now would be of the wrong one, so none can be. */
  payUnknown?: boolean;
  field: TradeAmount;
  onField: (next: TradeAmount) => void;
  detail: boolean;
  onDetail: (open: boolean) => void;
  /** OA-48: the coin a Buy or Sell opened the trade for, which names the button `Buy …` / `Sell …`. */
  focus?: string | null;
  /** Swap the two sides; `field` is what you sell next (the last quote's output). */
  onFlip: (field: TradeAmount) => void;
  onPick: (side: "in" | "out") => void;
  trading: CoinSheetTrading;
  /** Who pays the network fee; see `SwapWalletFee`. */
  walletFee: SwapWalletFee;
  hidden: boolean;
  focusAmount?: boolean;
  draftSurface?: string;
  slippageBps?: number;
  /** A coin page's ticket sets its own max slippage. */
  onSlippage?: (bps: number) => void;
  /** The wallet's coins, for Limit and DCA: they pay in the pool's quote coin whatever coin Market pays with. */
  walletCoins?: readonly WalletCoinView[];
}>) {
  const id = useId();
  const [confirmedQuote, setConfirmedQuote] = useState<SocialTradeQuote | null>(null);
  const successful = confirmedQuote !== null;
  const { coin, side, word } = formTrade(selectedCoin, outCoin, focus);
  const place = { coin, address: trading.walletAddress ?? null };
  const lastTrade = useLastTrade(trading, coin, active);
  const [failure, setFailure] = useState<Failure | null>(null);
  const toast = useToast();
  const balance = useSwapInputBalance(trading, selectedCoin, field, active);
  const { inCoin, balanceKnown, usesExactBalance, balanceStatus, atoms, retryBalance, refreshBalance } = balance;
  const { read: outRead, line: outLine } = useSwapSideBalance(trading, outCoin, active);
  const inPrice = useSwapSidePrice(inCoin, active);
  const outPrice = useSwapSidePrice(outCoin, active);
  const { request, key } = swapRequest({ active, inCoin, outCoin, atoms, walletAddress: trading.walletAddress, slippageBps });
  const form = typedKey(key, field);
  const terms = pressTerms(active, form, lastTrade);
  const { shown: shownPress, seal, busy, step, sends } = usePress(terms, (lost) => {
    // Another trade ended or went out meanwhile. A change the trader made themselves needs no word.
    if (pressedOn(form, lost)) setFailure({ key: form, message: PRESS_AGAIN });
    // Only a coin page's ticket stays under what covers it. A closed sheet has nowhere to say it.
    if (active || !persistent) return;
    setFailure({ key: formOf(lost), message: coveredLine(word) });
    toast(coveredLine(word));
  });
  const locked = successful || busy || lastTrade?.now === "checking";
  const { estimate, sealed, live } = useSwapQuotes({ active, inCoin, outCoin, request, seal, locked, ordering, trading });
  const { nowMs } = live;
  const snapshot = confirmedSnapshot(live, confirmedQuote);
  const inputRef = useRef<HTMLInputElement>(null);
  const scope = useRef<HTMLDivElement>(null);
  const [flips, setFlips] = useState(0);
  const mounted = useRef(true);
  /** The key of the trade this form waits for. */
  const sentKey = useRef<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (sentKey.current) leavePress(sentKey.current);
    };
  }, []);

  useSuccessFocus(successful, active, scope, inputRef);

  /** The trade on screen is another one now: whatever its last press asked, agreed to or came to is over. */
  const dropPress = () => {
    setFailure(null);
    step({ type: "drop" });
  };
  const clearDraft = () => {
    onField(typedAmount(""));
    onDetail(false);
    setConfirmedQuote(null);
    dropPress();
  };
  const follow = useSentTrade(place, lastTrade, (end) => {
    clearDraft();
    estimate.invalidate();
    if (end === "failed") setFailure({ key: null, message: SWAP_FAILED });
  });
  useConfirmedReset(successful, active, dock !== undefined, clearDraft);

  useEffect(() => {
    if (!focusAmount) return;
    return focusAfterDelay(() => inputRef.current, 60, { preventScroll: true });
  }, [focusAmount]);

  useSwapFlipMotion(flips, scope);

  // Filled as the screen is drawn: a cached quote does not change when a price arrives later.
  const priced = { ...snapshot, quote: quoteWithUsd(snapshot.quote, inPrice, outPrice), shown: quoteWithUsd(snapshot.shown, inPrice, outPrice) };
  const { panels, quote, quoteError, shownFailure, facts, rateState, routeError } = swapDisplay({ inLine: balance.line, outLine, inCoin, outCoin, snapshot: priced, hidden, form, press: shownPress, failure, walletFee, slippageBps });
  const cta = swapCta({
    signedIn: trading.signedIn,
    sessionPending: trading.sessionPending,
    balanceKnown: usesExactBalance ? balanceKnown : trading.balanceKnown,
    inCoin,
    outCoin,
    atoms,
    problem: balance.problem,
    snapshot,
    nowMs,
    busy,
    focus,
    estimate: live === estimate,
  });
  const balancePending = swapBalancePending(trading, active, balance);
  const { warning, asked } = usePayoutWarning(seal, sealed.quote !== null, quote, locked);
  const review = swapReview(seal, sealed.quote, cta, asked, word);
  const waiting = seal !== null && !locked && review === null;
  const last = repeatWords(lastTrade, side, shownPress, word);
  const secondLook = askedTwice(cta.enabled && !waiting, last.question, review);
  const title = tradeTitle(inCoin, outCoin, focus);
  const action = swapButton(cta, title, balancePending, secondLook);
  const verb = progressVerb(title);
  const funding = useSheetSwapFunding({
    trading, inCoin, outCoin, atoms, enabled: balanceKnown && active, locked, waiting, surface: draftSurface,
  });

  useDockSide(locked, dock, side => {
    const { direction } = swapDirection(inCoin, outCoin, focus, persistent);
    if (direction === side || !persistent) return;
    dropPress();
    if (direction) onFlip(flippedField(null, outCoin.decimals));
    else dock?.restore(side);
  });

  const flip = () => {
    const out = quote !== null && quote.out_coin === outCoin.coinType && quote.amount_out !== null ? BigInt(quote.amount_out) : null;
    dropPress();
    onFlip(flippedField(out, outCoin.decimals));
    setFlips((count) => count + 1);
    inputRef.current?.focus({ preventScroll: true });
  };

  const endPress = (message: string) => {
    step({ type: "drop" });
    setFailure({ key: form, message });
  };

  const press = () => {
    if (terms === null || locked || waiting || !cta.enabled) return;
    if (cta.action === "sign-in") {
      trading.onSignIn();
      return;
    }
    if (quote === null || quote.amount_out === null || quote.min_out === null) return;
    if (review !== null && !offeredNow(quote)) return endPress(PRICE_CHANGED_LINE);
    setFailure(null);
    const sending = sends({ type: "press", terms, second: mayRepeat(lastTrade, side), minOut: BigInt(quote.min_out), warning, confirms: review !== null });
    if (sending) void trade(sending, quote);
  };

  const trade = async ({ id: sent, maxFeeMist }: Press, quote: SocialTradeQuote) => {
    const idempotencyKey = newKey();
    sentKey.current = idempotencyKey;
    const outcome = await trading.trade({ quote, inCoin, outCoin, idempotencyKey, maxFeeMist, asked: { coin, side, word, beside: lastTrade?.digests ?? [] } })
      .catch((error): TradeOutcome => brokenTrade(error, idempotencyKey, place));
    sentKey.current = null;
    if (!mounted.current) return;
    if (outcome.status === "fee_required" && outcome.payable !== false) {
      const max = tradeMaxFee(outcome);
      const asks = step({ type: "fee", id: sent, maxFeeMist: max }).press !== null;
      // The question is about this price, so it stays on screen: an older estimate would ask about the change again.
      if (asks) estimate.show(quote);
      setFailure({ key: form, message: asks ? walletFeeAsk(max) : BLAST_CANT_PAY, cancelled: true });
      return;
    }
    step({ type: "end", id: sent });
    if (outcome.status === "pending") {
      follow(outcome.digest);
      return;
    }
    if (outcome.status === "traded") {
      // The balances moved: the next estimate is asked afresh.
      estimate.invalidate();
      setConfirmedQuote(quote);
      return;
    }
    if (outcome.status === "fee_required") {
      setFailure({ key: form, message: outcome.message ?? "Add native SUI to pay the network fee." });
      return;
    }
    setFailure({ key: form, message: outcome.message, cancelled: outcome.code === "rejected" });
    // The quote moved or lapsed: the estimate is asked again, and the next press seals afresh.
    if (outcome.code === "price_moved" || outcome.code === "quote_expired") estimate.refresh({ cancel: true });
  };

  const finishPress = useEffectEvent(() => {
    if (seal === null || locked) return;
    if (sealed.error !== null) {
      endPress(diagnosticMessage(SEAL_FAILED_LINE, sealed.error));
      return;
    }
    if (quote === null || sealed.quote === null) return;
    if (quote.quote_id === null) {
      if (quote.offer_refused === "insufficient_balance") refreshBalance(quote.balance_failure?.coin_type);
      endPress(sealRefusalLine(quote, inCoin.symbol) ?? SEAL_FAILED_LINE);
      return;
    }
    if (quote.min_out === null) {
      endPress(SEAL_FAILED_LINE);
      return;
    }
    if (usesExactBalance && balanceStatus === "loading") return;
    if (!offeredNow(quote) || !cta.enabled || cta.action !== "trade") {
      endPress(unsentLine(cta));
      return;
    }
    if (review !== null) return;
    const sending = sends({ type: "send", id: seal.id, terms: seal.terms });
    if (sending) void trade(sending, quote);
  });
  useEffect(() => {
    if (seal === null || (sealed.quote === null && sealed.error === null)) return;
    let current = true;
    queueMicrotask(() => {
      if (current) finishPress();
    });
    return () => { current = false; };
  }, [seal, sealed.quote, sealed.error, sealed.nowMs, cta.enabled, cta.action, cta.block?.reason, balanceStatus]);

  const changeField = (next: TradeAmount) => {
    dropPress();
    onField(next);
  };

  const walletSwitch = sheetWalletSwitch(draftSurface, inCoin, outCoin, atoms, focus, detail, slippageBps, funding);
  const outReading = usesExactBalance && !outLine.known && (trading.sessionPending === true || outRead.status === "loading");
  const rows: QuoteRows = {
    facts, priceChanged: review?.priceChanged,
    warnings: [...payoutRows(warning), ...otherWalletRow(inCoin, hidden, funding)],
  };
  // The button already says the coin is short: the price server's own words about that amount add nothing.
  const payShort = isPayShort(action, funding);
  const said = formSays(funding.canSwitch, shownFailure, payShort ? null : quoteError, last.notice);
  const maxFeeMist = shownPress?.maxFeeMist ?? null;
  return { terms: [terms, maxFeeMist, walletFee].join(" "), maxFeeMist, inCoin, outCoin, prices: { in: inPrice, out: outPrice }, field, onField: changeField, detail, onDetail, onPick, id, locked, payUnknown, amountLocked: holdsAmount(locked, payUnknown), busy, successful, checking: last.checking, inputRef, scope, panels, quote, rows, reading: quote === null && snapshot.loading, rateState, hasQuote: quote?.amount_out != null, routeError, warning, review: secondLook, cta: action, payShort, amountRefused: balance.problem?.tone === "wrong", verb, ...said, flip, press, leave: dropPress, waiting, waitingFor: waitWords(trading.sessionPending, balancePending), balanceKnown, balancePending, inBalanceShown: balance.line.known, shownCoin: balance.line.coin, inBalancePending: balancePending, outReading, retryBalance, usesExactBalance, walletSwitch };
}

/** Whether no amount can go in: the form is at work, or the coin it would be of is not known yet. */
const holdsAmount = (locked: boolean, payUnknown = false) => locked || payUnknown;

type SwapFormProps = Parameters<typeof useSwapFormControls>[0];
type SwapControls = ReturnType<typeof useSwapFormControls>;

/** On a short window the pinned button can cover the row that says why to look again, so it scrolls clear as it appears. */
function useUncoveredWarning(scope: RefObject<HTMLDivElement | null>, warning: string | null): void {
  useEffect(() => {
    if (warning === null) return;
    const row = [...scope.current?.querySelectorAll("dd[data-tone]") ?? []].at(-1);
    const action = scope.current?.querySelector("[data-trade-action]");
    if (!row || !action) return;
    const actionTop = action.getBoundingClientRect().top;
    const covered = row.getBoundingClientRect().bottom > actionTop + 1;
    // A trader who scrolled away keeps their place.
    if (covered && actionTop < window.innerHeight) row.scrollIntoView({ block: "nearest" });
  }, [scope, warning]);
}

/** A failure is an error; a cancel, or a last trade that may still go through, is not. */
function swapMessage({ quoteError, cancelled }: SwapControls): Readonly<{ error: string | null; notice: string | null }> {
  return cancelled ? { error: null, notice: quoteError } : { error: quoteError, notice: null };
}

export function SwapForm(props: SwapFormProps) {
  const { payLabel, flipWord, direction } = swapDirection(props.inCoin, props.outCoin, props.focus ?? null, props.persistent);
  const [ordering, setOrdering] = useState(false);
  const controls = useSwapFormControls({ ...props, ordering });
  const { inCoin, outCoin, field, detail, onDetail, onField, onPick, id, locked, payUnknown, amountLocked, inputRef, scope, panels, flip, rows, reading,
    warning, review, balanceKnown, balancePending, inBalanceShown, outReading } = controls;
  const phone = usePhoneLayout();
  const funding = useWalletFundingSwitch(controls.walletSwitch);
  useUncoveredWarning(scope, review?.verb ?? warning);
  const pickPreset = (pick: AmountPick | null) => onField(pick === null ? EMPTY_TRADE_AMOUNT : sellPresetAmount(pick, inCoin));

  const { onSlippage } = props;
  const { quote } = controls;
  const slippage = onSlippage && <SlippageChoices bps={quote?.slippage_bps ?? props.slippageBps ?? SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS} disabled={locked} onChange={onSlippage} />;
  const form = {
    "aria-label": tradeTitle(inCoin, outCoin, props.focus ?? null), ...quoteRows(rows, slippage), detailsOpen: detail, onDetailsOpen: onDetail,
    waiting: reading, locked, ...swapMessage(controls), action: funding.action ?? swapAction(controls, phone ? direction : null),
  };
  if (direction !== null) {
    // A coin page's ticket: the same card as every other coin page (CoinTradeCard), side, then order type.
    return <InlineOrders id={id} direction={direction} flip={flip} locked={locked} coin={direction === "sell" ? inCoin : outCoin} busy={controls.busy} onOrder={controls.leave} onOrdering={setOrdering}
      walletCoins={balanceKnown ? props.walletCoins ?? [inCoin, outCoin] : null}>
      <div ref={scope} data-inline-direction={direction} id={`${id}-panel-${direction}`} role="tabpanel" aria-labelledby={`${id}-tab-${direction}`}>
        <TicketForm {...form} amountLocked={amountLocked} side={direction} {...coinPageSides(controls, payLabel, pickPreset)} fees={coinQuoteFees(quote, inCoin, outCoin, props.walletFee, controls.prices, controls.maxFeeMist)} />
        {funding.sheet}
      </div>
    </InlineOrders>;
  }
  const presets = <AmountPresets selected={(percents) => selectedSellPreset(field, inCoin, percents)} disabled={amountLocked || !balanceKnown} off={() => !inCoin.atoms} onPick={pickPreset} />;
  return (
    <div ref={scope}>
      <TransactionForm {...form} inputs={<SwapPair balancePending={balancePending} inBalanceShown={inBalanceShown} outReading={outReading} payLabel={payLabel} flipWord={flipWord} field={field} flip={flip} id={id} inCoin={inCoin} inputRef={inputRef} locked={locked} payUnknown={payUnknown} onField={onField} onPick={onPick} outCoin={outCoin} panels={panels} short={controls.payShort} refused={controls.amountRefused}
        presets={presets} />} dock={props.persistent ? undefined : (end) => <TradeDock docked>{end}</TradeDock>} />
      {funding.sheet}
    </div>
  );
}

/** What a coin page's ticket pays and gets. */
function coinPageSides(controls: SwapControls, payLabel: string, onPreset: (pick: AmountPick | null) => void): Pick<TicketFormProps, "pay" | "get"> {
  const { inCoin, outCoin, field, onField, onPick, id, locked, payUnknown, amountLocked, inputRef, panels, balanceKnown, balancePending, inBalanceShown, outReading, payShort, amountRefused } = controls;
  return {
    pay: {
      label: payLabel, labelFor: `${id}-amount`, value: field.typed, symbol: inCoin.symbol, coinType: inCoin.coinType, dollar: dollarCoin(inCoin.coinType),
      balance: <TradeBalance id={`${id}-balance`} pending={balancePending && !inBalanceShown} tone={payShort ? "down" : null} {...balanceParts(panels.inBalance, inCoin.symbol)} />,
      amount: <><AmountInput id={id} field={field} inputRef={inputRef} invalid={payShort || amountRefused} locked={locked} payUnknown={payUnknown} onField={onField} />{field.whole ? <span className="sr" id={`${id}-mode`}>Whole balance</span> : null}</>,
      coin: <CoinChip coin={inCoin} disabled={locked} aria-label={`Change sell token (${inCoin.symbol})`} onClick={() => onPick("in")} side="in" />,
      usd: <span id={`${id}-in-usd`}><UsdFigure text={panels.inUsd} /></span>,
      presets: <AmountPresets selected={(percents) => selectedSellPreset(field, inCoin, percents)} disabled={amountLocked || !balanceKnown} off={() => !inCoin.atoms} onPick={onPreset} />,
    },
    get: {
      label: "You get", value: panels.out.text, muted: panels.out.muted, pending: panels.out.pending, symbol: outCoin.symbol,
      balance: <TradeBalance pending={outReading} {...balanceParts(panels.outBalance, outCoin.symbol)} />,
      coin: <CoinChip coin={outCoin} disabled={locked} aria-label={`Change receive token (${outCoin.symbol})`} onClick={() => onPick("out")} side="out" />,
      usd: panels.outUsd === null || panels.outUsd === NO_VALUE ? null : panels.outUsd,
    },
  };
}

/** A panel balance ("6,396.63\u00a0JOEY") as the card's figure and unit; null keeps the slot empty. */
function balanceParts(text: string | null, symbol: string) {
  if (text === null) return {};
  text = text.replace(/^Balance\s+/, "");
  const unit = text.endsWith(`\u00a0${symbol}`) ? symbol : null;
  return { figure: unit ? text.slice(0, -symbol.length - 1) : text, unit };
}

/** The pay amount: the native field, its whole-balance mode named to screen readers. */
function AmountInput({ id, field, inputRef, invalid, locked, payUnknown, onField }: Readonly<{
  id: string; field: TradeAmount; inputRef: RefObject<HTMLInputElement | null>; invalid: boolean; locked: boolean; payUnknown?: boolean; onField: (next: TradeAmount) => void;
}>) {
  return <TextField
    line
    aria-invalid={invalid}
    aria-describedby={`${id}-in-usd${field.whole ? ` ${id}-mode` : ""}`}
    autoComplete="off"
    data-coin-focus=""
    data-mode={field.whole ? "whole" : "typed"}
    disabled={locked}
    readOnly={payUnknown}
    id={`${id}-amount`}
    inputMode="decimal"
    {...decimalFieldProps((text) => onField(typedAmount(text)), { locked: payUnknown })}
    placeholder="0"
    ref={inputRef}
    value={field.typed}
  />;
}

/**
 * Market · Limit · DCA on a coin page's inline trade, as on a curve's rail: the tabs show once the
 * page publishes the coin's live cap. Limit and DCA replace the market ticket (`children`) and trade
 * against the pool's quote coin (owner rule 2026-12-17), whatever coin Market pays with.
 */
function InlineOrders({ id, direction, flip, locked, busy, coin, onOrder, onOrdering, walletCoins, children }: Readonly<{
  id: string; direction: "buy" | "sell"; flip: () => void; locked: boolean; coin: WalletCoinView;
  /** The market trade is being signed or sent. */
  busy: boolean;
  /** Limit or DCA took the place of the market trade. */
  onOrder: () => void;
  /** Whether it still has it. */
  onOrdering: (ordering: boolean) => void;
  /** Null while the wallet's balances are read. */
  walletCoins: readonly WalletCoinView[] | null; children: ReactNode;
}>) {
  const quote = useTicketMarket(coin.coinType)?.quote ?? null;
  const asset = quote ? { symbol: coin.symbol, decimals: coin.decimals, coinType: coin.coinType, quote } : null;
  const orders = useOrderTabs(asset, null, direction, (side) => { if (side !== direction) flip(); }, busy);
  const market = orders.mode === "market";
  const left = useEffectEvent(onOrder);
  useEffect(() => {
    if (market) return;
    left();
    onOrdering(true);
    return () => onOrdering(false);
  }, [market, onOrdering]);
  const phone = usePhoneLayout();
  // The order's own pair coin, which outlasts the page's live one while the wallet signs.
  const balances = walletCoins && orders.market && listedBalances(walletCoins, orders.market.quoteType, coin.coinType);
  return <CoinTradeCard id={id} side={orders.side} sideLocked={locked || orders.locked} onSide={(next) => { if (next !== direction) flip(); }} modes={orders.tabs}
    className={styles.swapDialog} data-trade-dock={phone || undefined}>
    <OrderHost orders={orders} id={id} coin={coin} balances={balances}>{children}</OrderHost>
  </CoinTradeCard>;
}

/** What the page's list says the wallet holds of the order's two coins. A zero may only mean the list never read it. */
const listedBalances = (coins: readonly WalletCoinView[], quoteType: string, coinType: string) =>
  ({ quote: walletCoinOf(coins, quoteType)?.atoms || null, meme: walletCoinOf(coins, coinType)?.atoms || null });

/** The sheet's list can name one coin twice (a zero preferred SUI as 0x2::sui::SUI beside the wallet's long form): take the held one. */
function walletCoinOf(coins: readonly WalletCoinView[], coinType: string): WalletCoinView | null {
  return coins.filter((entry) => sameCoin(entry.coinType, coinType)).reduce<WalletCoinView | null>((best, entry) => !best || entry.atoms > best.atoms ? entry : best, null);
}

/** Inline trades name both sides only while the coin in focus is part of the pair. */
function swapDirection(input: WalletCoinView, output: WalletCoinView, focus: string | null, inline = false) {
  const action = sideInFocus(focus) ? tradeAction(input, output, focus) : null;
  return { ...sideWords(action), direction: inline && action !== "trade" ? action : null };
}

function SwapPair({ balancePending, inBalanceShown, outReading, payLabel, flipWord, id, field, inCoin, outCoin, locked, payUnknown, onField, inputRef, onPick, panels, flip, presets, short, refused }: Readonly<{
  balancePending: boolean; inBalanceShown: boolean; outReading: boolean; payLabel: string; flipWord?: string | null; id: string; field: TradeAmount; inCoin: WalletCoinView; outCoin: WalletCoinView; locked: boolean; payUnknown?: boolean;
  onField: (next: TradeAmount) => void; inputRef: RefObject<HTMLInputElement | null>; onPick: (side: "in" | "out") => void;
  panels: ReturnType<typeof swapPanels>; flip: () => void; presets: ReactNode; short: boolean; refused: boolean;
}>) {
  return <>{/* The Swap board's boxes: the label and balance over the amount and its coin, the dollar value under it. */}
      <div className={styles.swapPair}>
        <div className={styles.amt} data-panel="">
          <div className={styles.amtTop}>
            <label htmlFor={`${id}-amount`}>{payLabel}</label>
            <BalanceLine id={`${id}-balance`} pending={balancePending && !inBalanceShown} short={short} symbol={inCoin.symbol} text={panels.inBalance} />
          </div>
          <div className={styles.amtRow}>
            <AmountFit value={field.typed}>
              <FieldBoxInput
                line
                aria-invalid={short || refused}
                aria-describedby={`${id}-in-usd${field.whole ? ` ${id}-mode` : ""}`}
                autoComplete="off"
                data-coin-focus=""
                data-mode={field.whole ? "whole" : "typed"}
                disabled={locked}
                readOnly={payUnknown}
                id={`${id}-amount`}
                inputMode="decimal"
                {...decimalFieldProps((text) => onField(typedAmount(text)), { locked: payUnknown })}
                placeholder="0"
                ref={inputRef}
                value={field.typed}
              />
            </AmountFit>
            <CoinChip coin={inCoin} disabled={locked} aria-label={`Change sell token (${inCoin.symbol})`} onClick={() => onPick("in")} side="in" />
          </div>
          <div className={styles.amtFoot}>
            <span className={clsx(panels.out.pending && styles.pending)} id={`${id}-in-usd`}><UsdFigure text={panels.inUsd} /></span>
            {/* The selected Max chip shows whole-balance mode; the field names it to screen readers only. */}
            {field.whole ? <span className="sr" id={`${id}-mode`}>Whole balance</span> : null}
            {presets}
          </div>
        </div>
        <div className={styles.flipSlot}>
          <ButtonBase aria-label={flipLabel(flipWord, inCoin.symbol, outCoin.symbol)} className={styles.swapFlip} data-flip="" data-worded={flipWord ? "" : undefined} disabled={locked} onClick={flip} title="Flip">
            <span className={styles.swapFlipIcon} data-flip-icon=""><FlipIcon /></span>
            {flipWord ? <span aria-hidden="true">{flipWord}</span> : null}
          </ButtonBase>
        </div>
        <div aria-live="polite" className={styles.amt} data-panel="">
          <div className={styles.amtTop}>
            <span className={styles.lbl}>You get</span>
            <BalanceLine pending={outReading} symbol={outCoin.symbol} text={panels.outBalance} />
          </div>
          <div className={styles.amtRow}>
            <AmountFit value={panels.out.text}>
              <b className={clsx(styles.amtVal, "num", panels.out.muted && styles.zero, panels.out.pending && styles.pending)} data-out="">
                {panels.out.text}
              </b>
            </AmountFit>
            <CoinChip coin={outCoin} disabled={locked} aria-label={`Change receive token (${outCoin.symbol})`} onClick={() => onPick("out")} side="out" />
          </div>
          {/* A dollar coin has no dollar line, but its line keeps its height: a flip never moves the button. */}
          <div className={styles.amtFoot}>
            <span className={clsx(panels.out.pending && styles.pending)}><UsdFigure text={panels.outUsd ?? NO_VALUE} /></span>
          </div>
        </div>
      </div></>;
}

/** A dollar line shows a value or nothing: an unknown one keeps the line's height and reads as blank, never a dash. */
function UsdFigure({ text }: Readonly<{ text: string }>) {
  return text === NO_VALUE ? <span aria-hidden>{"\u00a0"}</span> : text;
}

function spendLabel({ field, inCoin, outCoin }: SwapControls, side: "buy" | "sell"): string {
  const atoms = parseAtoms(field.typed, inCoin.decimals);
  if (side === "sell") return atoms ? `Sell ${spentText(atoms, inCoin)}` : `Sell ${inCoin.symbol}`;
  return atoms ? `Buy ${spentText(atoms, inCoin)} of ${outCoin.symbol}` : `Buy ${outCoin.symbol}`;
}

/** What the button says while the trade is off, and where a press then leads: a failed balance read is asked again. */
function swapBlock({ cta, retryBalance, inputRef, scope, onPick }: SwapControls): ActionBlock | undefined {
  if (retryBalance) return { reason: BALANCE_FAILED, fix: retryBalance };
  if (!cta.block) return undefined;
  const { reason, tone, field } = cta.block;
  const pickOut = () => {
    // The coin list gives the focus back to the control it was opened from.
    scope.current?.querySelector<HTMLElement>('[data-coin-pick="out"]')?.focus({ preventScroll: true });
    onPick("out");
  };
  const goTo = { pay: () => inputRef.current?.focus(), get: pickOut, slippage: undefined };
  return { reason, tone, goTo: field && goTo[field] };
}

/** `spends`: a phone's ticket, whose button names what leaves the wallet to its last digit, a second look included. */
function swapAction(controls: SwapControls, spends: "buy" | "sell" | null = null): MainActionProps {
  const { id, cta, review, verb, successful, checking, waiting, waitingFor, balancePending, press } = controls;
  const running = cta.busy || waiting ? `${verb}…` : undefined;
  // A question about a second trade is the whole button, as on the curve.
  const spending = spends && cta.action === "trade" && !cta.block && review?.repeats !== true ? spendLabel(controls, spends) : null;
  return {
    "aria-describedby": balancePending ? `${id}-balance` : undefined, asPressed: true, terms: controls.terms, onPress: press, verb: spending === null ? cta.label : [review?.why, spending].filter(Boolean).join(". "), buys: cta.action === "trade" && verb === "Buying", block: swapBlock(controls),
    waiting: !cta.enabled && waitingFor, working: checking ?? running, done: successful ? "Successful" : undefined,
  };
}

/** A balance line: the figure stays on one line, a no-break space keeps the ticker with it, and a long ticker breaks inside itself (the shared ticker class). */
function BalanceLine({ id, pending, short, text, symbol }: Readonly<{ id?: string; pending?: boolean; short?: boolean; text: string | null; symbol: string }>) {
  if (pending) return <span id={id}>Balance <SkeletonLine label="Checking balance" /></span>;
  // The slot stays (empty) so the row never shifts when the read answers.
  if (text === null) return <span id={id} />;
  const figure = text.endsWith(`\u00a0${symbol}`) ? text.slice(0, -symbol.length - 1) : text;
  return (
    <span className={clsx(short && styles.balShort)} id={id}>
      <span className={styles.balFigure}>{figure}</span>
      {figure === text ? null : <>{"\u00a0"}<span className="ticker">{symbol}</span></>}
    </span>
  );
}

