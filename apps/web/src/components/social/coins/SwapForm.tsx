"use client";
import type { TradeSettlement } from "../trade/trade-kit.ts";
import { useTradeSideRequest, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { CoinQuote } from "#web/components/blast-ui/blocks/coin/CoinQuote.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { FieldBoxInput, Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { CoinTradeCard, SlippageChoices, TradeBalance, TradeCoin, TradeDock, TradePair, TradePanel } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { focusAfterDelay } from "#web/lib/deferred-focus.ts";
import { AmountPresets } from "./AmountPresets.tsx";
import { exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { instantFeedback } from "#web/components/blast-ui/feedback-motion.ts";
import { EASE_OUT, T2 } from "#web/components/blast-ui/motion-tokens.ts";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { Button, DisclosureButton } from "#web/components/blast-ui/Button.tsx";

import { SkeletonLine, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorCopy, publicErrorMessage } from "#web/lib/errors.ts";
import { isOffered, sealRefusalLine } from "../trades/trade-quote-view";

import clsx from "clsx";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS, type SocialTradeQuote, type TradeFeeRequired } from "@blast/core/web/contracts/trades.ts";

import { TickerText } from "#web/components/blast-ui/Ticker.tsx";
import type { WalletCoinView } from "./coin-model";
import styles from "./coins.module.css";
import { CoinChip } from "./CoinChip";
import { FlipIcon, KnowCheckIcon } from "./CoinPickerIcons";
import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { sideInFocus, flipLabel, sideWords } from "./swap-side-words.ts";
import { quoteDiagnostic, canTrade, coinQuoteFacts, costSentence, ENTER_AMOUNT_LINE, FINDING_PRICE, flippedField, progressVerb, quoteWithUsd, swapCta, swapPanels, swapPayoutWarning, swapQuoteRequest, tradeAction, tradeTitle, txRows, txSummary, type SwapWalletFee, type TxRow } from "./swap-model";
import { useQuoteUsd } from "../prices/use-quote-usd.ts";
import { useTradeQuoteQuery } from "../trade/trade-quote-query.ts";
import { tradeQuoteReader, type TradeQuoteRequester } from "../trades/trades-client.ts";
import { estimateReads, usdPriceText, type TradeRouteFinder } from "../trade/trade-estimate.ts";
import { TRADE_QUOTE_SHOWN_REFRESH_MS, tradeRequestKey, type TradeQuoteSnapshot } from "../trade/trade-quotes.ts";
import { exactMaxAmount, tokenAmountAtoms, selectedSellPreset, sellPresetAmount, SELL_PRESETS, typedAmount, type TradeAmount } from "../trade/trade-ticket.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";
import { refreshWalletCoinBalance, useWalletCoinBalance } from "./use-wallet-coin-balance";
import { usePublishHeldBalance } from "#web/components/launchpad/trade/held-balance.tsx";
import { OrderTicket } from "#web/components/blast-ui/blocks/coin/OrderTicket.tsx";
import { sameCoin } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { useMarketFigures, type OrderQuote } from "#web/components/launchpad/trade/orders/order-store.ts";
import { useOrderTabs } from "#web/components/launchpad/trade/orders/OrderModeTabs.tsx";
import { useOrderTicket } from "#web/components/launchpad/trade/orders/use-order-ticket.tsx";
import { useSwapWalletFunding, WalletFundingSwitch } from "./WalletFundingSwitch";

/** What the sheet asks its host to trade: the quote the button showed, pinned (R3-31). */
export type TradeAsk = Readonly<{
  quote: SocialTradeQuote;
  inCoin: WalletCoinView;
  outCoin: WalletCoinView;
  /** One per quote the person pressed for; the same again when they accept the fee. */
  idempotencyKey: string;
  /** Pay the network fee from the wallet's SUI (after `fee_required`). */
  acceptFee: boolean;
}>;

/**
 * How a trade ended, for the sheet. `traded` settles on the button before
 * resetting the amounts; `pending` closes with the host's toast; `fee_required` asks the person to
 * pay the fee themselves; `failed` keeps a readable alert until the amount changes.
 */
export type TradeOutcome =
  | Readonly<{ status: "traded" }>
  | Readonly<{ status: "pending"; recheck?: () => Promise<TradeSettlement> }>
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
}>;

const newKey = () => crypto.randomUUID();
/** "Successful" holds on the button at least this long (MA-8), so it can be read before the form resets. */
export const SWAP_SUCCESS_MS = 4_000;

/** The minimum and warning that were on screen when the user pressed Swap. */
type Seal = Readonly<{ key: string | null; press: number; minOut: bigint; warning: string | null }>;

function quoteWithWalletFee(quote: SocialTradeQuote | null, mist: string | null): SocialTradeQuote | null {
  if (quote === null || mist === null) return quote;
  return { ...quote, network_fee: { payer: "wallet", label: "Paid from your SUI", estimate_mist: mist } };
}

/** A sent trade still confirming: the line beside the off button (DS rule 18). */
const PENDING_LINE = "Waiting for your wallet. Check it before you trade again.";
/** The line beside the button while a balance it needs is read. */
const BALANCE_CHECK_LINE = "Checking your balance…";
const offeredNow = (quote: SocialTradeQuote) => isOffered(quote, Date.now());

const PRICE_CHANGED_LINE = "The price changed before sending. Nothing was sent.";
const PRICE_MOVED_LINE = "Price changed. Review the new minimum.";
/** A press whose sealed quote could not be asked (busy, offline): nothing is asked again until the next press. */
export const SEAL_FAILED_LINE = "The price could not be confirmed. Nothing was sent. Press to try again.";

/** The estimate is kept fresh while it is on screen (never while the tab is hidden). */
const ESTIMATE_POLICY = { shownRefreshMs: TRADE_QUOTE_SHOWN_REFRESH_MS } as const;

function activeQuoteRequest(active: boolean, inCoin: WalletCoinView, outCoin: WalletCoinView, atoms: bigint | null) {
  if (!active || !canTrade(inCoin) || !canTrade(outCoin)) return null;
  return swapQuoteRequest(inCoin, outCoin, atoms);
}

/** A failure kept for its amount. A retryable failure allows a fresh press. `cancelled`: a no in the wallet, a calm status. */
type Failure = Readonly<{ key: string | null; message: string; retry?: boolean; cancelled?: boolean }>;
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
    funding: check.funding, qualifies: check.qualifies, surface,
    draft: atoms === null ? null : {
      screen: { kind: "trade" as const, key: inCoin.key, out: outCoin.key, ...(focus ? { focus } : {}) },
      coins: [inCoin, outCoin],
      amount: groupDigits(exactText({ n: atoms, scale: inCoin.decimals })),
      detail, slippageBps,
    },
  };
}

function swapFundingCost(coin: WalletCoinView, cost: string | null, hidden: boolean, check: ReturnType<typeof useSheetSwapFunding>) {
  const { funding, canSwitch } = check;
  if (!funding.funds || hidden || canSwitch) return cost;
  const amount = groupDigits(exactText({ n: funding.funds.atoms, scale: coin.decimals }));
  return `${cost ?? "The active wallet cannot cover this swap."} ${funding.name} has ${amount} ${coin.symbol}.`;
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
function swapDisplay({ inLine, outLine, inCoin, outCoin, snapshot, hidden, key, fee, failure, walletFee, focus, atoms, itemized }: Readonly<{
  inLine: ShownBalance; outLine: ShownBalance;
  inCoin: WalletCoinView; outCoin: WalletCoinView; snapshot: TradeQuoteSnapshot; hidden: boolean;
  key: string | null; fee: Readonly<{ key: string | null; mist: string }> | null; failure: Failure | null;
  walletFee: SwapWalletFee; focus: string | null; atoms: bigint | null; itemized: boolean;
}>) {
  const quoteError = quoteDiagnostic(snapshot);
  const panels = swapPanels({ inCoin: inLine.coin, outCoin: outLine.coin, snapshot, hidden, balanceKnown: inLine.known, outBalanceKnown: outLine.known });
  const effectiveFee = fee?.key === key ? fee : null;
  const quote = quoteWithWalletFee(snapshot.quote, effectiveFee?.mist ?? null);
  const effectiveWalletFee = effectiveFee === null ? walletFee : "wallet";
  const shownFailure = failure?.key === key ? failure : null;
  // While a new amount is asked, the line keeps the last answer's rate for this pair (the panels keep it, faint).
  const summary = txSummary({ inCoin, outCoin, quote, shown: quote === null && snapshot.loading ? snapshot.shown : null });
  const rows = txRows({ outCoin, quote, walletFee: effectiveWalletFee });
  const rateState: "failed" | "asking" | "live" = quoteError !== null ? "failed" : quote === null && snapshot.loading ? "asking" : "live";
  // Keep the actionable gas shortfall when the other costs have their own rows.
  const money = itemized && quote?.balance_failure?.reason !== "gas"
    ? null
    : costSentence({ inCoin, outCoin, quote, focus, atoms });
  const routeReason = quote?.unavailable_reason;
  const routeError = routeReason === "no_pool" || routeReason === "pool_unavailable"
    ? diagnosticMessage(publicErrorCopy(routeReason), { code: routeReason })
    : null;
  return { panels, quote, quoteError, shownFailure, summary, rows, rateState, routeError, money };
}

/** Hold the estimate while a press requests its sealed quote for the same amount. */
function useSwapQuotes({ active, inCoin, outCoin, atoms, locked, trading, slippageBps }: Readonly<{
  active: boolean;
  inCoin: WalletCoinView;
  outCoin: WalletCoinView;
  atoms: bigint | null;
  locked: boolean;
  trading: CoinSheetTrading;
  slippageBps?: number;
}>) {
  const asked = activeQuoteRequest(active, inCoin, outCoin, atoms);
  const request = asked && slippageBps !== undefined ? { ...asked, slippage_bps: slippageBps } : asked;
  const key = tradeRequestKey(request);
  const [pressed, setPressed] = useState<Seal | null>(null);
  const serverQuote = tradeQuoteReader(trading.requestQuote);
  const estimate = useTradeQuoteQuery({
    ...estimateReads(trading.findRoute, [inCoin, outCoin], serverQuote),
    request,
    held: locked || pressed !== null,
    active,
    scope: "estimate",
    policy: ESTIMATE_POLICY,
  });
  const seal = active && pressed !== null && pressed.key === key ? pressed : null;
  if (pressed !== null && seal === null) setPressed(null);
  // Per mount, so a press never joins a sealed quote cached by an earlier mount of the sheet.
  const [mount] = useState(newKey);
  const sealed = useTradeQuoteQuery({ read: serverQuote, request: seal === null ? null : request, now: true, held: true, active, scope: `seal:${mount}:${seal?.press ?? 0}` });
  // Show the sealed answer until the press ends or the amount changes.
  const live = seal !== null && (sealed.quote !== null || sealed.error !== null) ? sealed : estimate;
  return { key, estimate, sealed, seal, live, setPressed };
}

/**
 * The payout warning to show. Once the sealed quote asks about a new one, the press keeps that question:
 * a display price that later changes or goes missing must not answer it for the user.
 */
function usePayoutWarning(seal: Seal | null, answered: boolean, quote: SocialTradeQuote | null, locked: boolean) {
  const [kept, setKept] = useState<Readonly<{ press: number; warning: string }> | null>(null);
  const live = locked ? null : swapPayoutWarning(quote);
  const asked = !locked && seal !== null && kept?.press === seal.press ? kept.warning : null;
  if (seal !== null && answered && asked === null && live !== null && live !== seal.warning) setKept({ press: seal.press, warning: live });
  return { warning: live ?? asked, asked: asked !== null };
}

function swapReview(seal: Seal | null, quote: SocialTradeQuote | null, cta: ReturnType<typeof swapCta>, asked: boolean) {
  if (seal === null || quote?.min_out == null || !cta.enabled || cta.action !== "trade") return null;
  if (BigInt(quote.min_out) < seal.minOut) return PRICE_MOVED_LINE;
  return asked ? "Review the payout before confirming." : null;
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
  const needsBalance = usesExactBalance && !known && field.mode !== "typed" && field.fixedAtoms === undefined;
  const status = walletBalance.status;
  const retry = status === "unavailable" ? walletBalance.retry : null;
  const refresh = (coinType?: string) => {
    if (walletAddress) void refreshWalletCoinBalance(queries, walletAddress, coinType ?? inCoin.coinType);
  };
  return { inCoin, line, balanceKnown: known, usesExactBalance, balanceStatus: status, atoms: needsBalance ? null : tokenAmountAtoms(field, inCoin), retryBalance: retry, refreshBalance: refresh };
}

/**
 * A coin's dollar price, to fill the values a quote came without: its own, else the app's price read,
 * which is null while old or unknown. Only a coin with no price of its own is asked about.
 */
function useSwapSidePrice(coin: WalletCoinView, active: boolean) {
  const market = useQuoteUsd(active && coin.price === null ? coin.coinType : null);
  return { coinType: coin.coinType, decimals: coin.decimals, usdPrice: usdPriceText(coin.price) ?? market };
}

function swapBalanceAction(trading: CoinSheetTrading, active: boolean, balance: ReturnType<typeof useSwapInputBalance>, action: ReturnType<typeof swapCta>) {
  const { usesExactBalance, balanceStatus } = balance;
  const pending = usesExactBalance && active && (trading.sessionPending === true || balanceStatus === "loading");
  const failed = usesExactBalance && trading.signedIn && !pending && balanceStatus === "unavailable";
  return { pending, action: failed ? { ...action, reason: "Your balance could not load." } : action };
}

function swapButtonView(cta: ReturnType<typeof swapCta>, title: string, balancePending: boolean, confirming: boolean, pending: boolean, money: string | null) {
  if (balancePending) return { action: { ...cta, label: title, enabled: false }, cost: pending ? PENDING_LINE : BALANCE_CHECK_LINE };
  return { action: confirming ? { ...cta, label: "Confirm swap" } : cta, cost: pending ? PENDING_LINE : cta.reason ?? money };
}

type PendingSwap = Extract<TradeOutcome, { status: "pending" }>;

/** Recheck only the submitted digest. A new dock press must never resend an unresolved swap. */
function usePendingSwap(active: boolean, pending: PendingSwap | null, settled: (outcome: "confirmed" | "failed") => void) {
  const finish = useEffectEvent(settled);
  // The shell can find the swap settled first. The balances move then, so an open form asks again and is told.
  const ownChanges = useWalletBalanceRevision();
  useEffect(() => {
    const read = pending?.recheck;
    if (!active || !read) return;
    let current = true;
    let checking = false;
    async function check() {
      if (!read || checking || document.visibilityState === "hidden") return;
      checking = true;
      const status = await read().catch(() => "pending" as const);
      checking = false;
      if (current && status !== "pending") {
        current = false;
        finish(status);
      }
    }
    void check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      current = false;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [active, pending, ownChanges]);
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
}: Readonly<{
  active: boolean;
  persistent?: boolean;
  dock?: Readonly<{ applied: RefObject<TradeSideRequest | null>; restore: (side: TradeSideRequest["side"]) => void }>;
  inCoin: WalletCoinView;
  outCoin: WalletCoinView;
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
}>, itemized = false) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [confirmedQuote, setConfirmedQuote] = useState<SocialTradeQuote | null>(null);
  const successful = confirmedQuote !== null;
  const [submitted, setSubmitted] = useState<PendingSwap | null>(null);
  const pending = submitted !== null;
  const locked = busy || successful || pending;
  const [failure, setFailure] = useState<Failure | null>(null);
  const balance = useSwapInputBalance(trading, selectedCoin, field, active);
  const { inCoin, balanceKnown, usesExactBalance, balanceStatus, atoms, retryBalance, refreshBalance } = balance;
  const { read: outRead, line: outLine } = useSwapSideBalance(trading, outCoin, active);
  const inPrice = useSwapSidePrice(inCoin, active);
  const outPrice = useSwapSidePrice(outCoin, active);
  const [fee, setFee] = useState<Readonly<{ key: string | null; mist: string }> | null>(null);
  const { key, estimate, sealed, seal, live, setPressed } = useSwapQuotes({ active, inCoin, outCoin, atoms, locked, trading, slippageBps });
  const { nowMs } = live;
  const snapshot = confirmedQuote === null ? live : { ...live, quote: confirmedQuote, loading: false, error: null };
  const keys = useRef(new Map<string, string>());
  const inputRef = useRef<HTMLInputElement>(null);
  const scope = useRef<HTMLDivElement>(null);
  const [flips, setFlips] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useSuccessFocus(successful, active, scope, inputRef);

  const clearDraft = () => {
    onField(typedAmount("", inCoin.decimals));
    onDetail(false);
    setConfirmedQuote(null);
    setFee(null);
    setFailure(null);
    keys.current.clear();
  };
  // Finding it settled makes every balance read again (`tradeCheck`), so the form asks for none itself.
  usePendingSwap(active, submitted, status => {
    setSubmitted(null);
    clearDraft();
    estimate.invalidate();
    if (status === "failed") setFailure({ key: null, message: "Swap failed on Sui. No swap was made." });
  });
  useConfirmedReset(successful, active, dock !== undefined, clearDraft);

  useEffect(() => {
    if (!focusAmount) return;
    return focusAfterDelay(() => inputRef.current, 60, { preventScroll: true });
  }, [focusAmount]);

  useSwapFlipMotion(flips, scope);

  // Filled as the screen is drawn: a cached quote does not change when a price arrives later.
  const priced = { ...snapshot, quote: quoteWithUsd(snapshot.quote, inPrice, outPrice), shown: quoteWithUsd(snapshot.shown, inPrice, outPrice) };
  const { panels, quote, quoteError, shownFailure, summary, rows, rateState, routeError, money } = swapDisplay({ inLine: balance.line, outLine, inCoin, outCoin, snapshot: priced, hidden, key, fee, failure, walletFee, focus, atoms, itemized });
  const swapAction = swapCta({
    signedIn: trading.signedIn,
    sessionPending: trading.sessionPending,
    balanceKnown: usesExactBalance ? balanceKnown : trading.balanceKnown,
    inCoin,
    outCoin,
    atoms,
    snapshot,
    nowMs,
    busy,
    failed: shownFailure !== null && shownFailure.retry !== true,
    focus,
    estimate: live === estimate,
  });
  const { pending: balancePending, action: cta } = swapBalanceAction(trading, active, balance, swapAction);
  const { warning, asked } = usePayoutWarning(seal, sealed.quote !== null, quote, locked);
  const review = swapReview(seal, sealed.quote, cta, asked);
  const waiting = seal !== null && !locked && review === null;
  const title = tradeTitle(inCoin, outCoin, focus);
  const { action, cost } = swapButtonView(cta, title, balancePending, review !== null, pending, money);
  const verb = progressVerb(title);
  const funding = useSheetSwapFunding({
    trading, inCoin, outCoin, atoms, enabled: balanceKnown && active, locked, waiting, surface: draftSurface,
  });

  useDockSide(locked, dock, side => {
    const { direction } = swapDirection(inCoin, outCoin, focus, persistent);
    if (direction === side || !persistent) return;
    setFailure(null);
    setFee(null);
    if (direction) onFlip(flippedField(null, outCoin.decimals));
    else dock?.restore(side);
  });

  const flip = () => {
    const out = quote !== null && quote.out_coin === outCoin.coinType && quote.amount_out !== null ? BigInt(quote.amount_out) : null;
    setFailure(null);
    setFee(null);
    onFlip(flippedField(out, outCoin.decimals));
    setFlips((count) => count + 1);
    inputRef.current?.focus({ preventScroll: true });
  };

  const presses = useRef(0);
  const sentPress = useRef(0);
  const endPress = (message: string) => {
    setFailure({ key, message, retry: true });
    setPressed(null);
  };

  const press = () => {
    if (!active || locked || waiting || !cta.enabled) return;
    if (cta.action === "sign-in") {
      trading.onSignIn();
      return;
    }
    if (quote === null || quote.amount_out === null || quote.min_out === null) return;
    if (review !== null && seal !== null) {
      if (offeredNow(quote)) void trade(seal, quote);
      else endPress(PRICE_CHANGED_LINE);
      return;
    }
    setFailure(null);
    presses.current += 1;
    setPressed({ key, press: presses.current, minOut: BigInt(quote.min_out), warning });
  };

  const trade = async (confirmedPress: Seal, quote: SocialTradeQuote) => {
    if (quote.quote_id === null || sentPress.current === confirmedPress.press) return;
    sentPress.current = confirmedPress.press;
    const acceptFee = fee !== null && fee.key === key;
    const idempotencyKey = keys.current.get(quote.quote_id) ?? newKey();
    keys.current.set(quote.quote_id, idempotencyKey);
    setBusy(true);
    const outcome = await trading.trade({ quote, inCoin, outCoin, idempotencyKey, acceptFee }).catch((error): TradeOutcome => ({ status: "failed", code: "execution_unconfirmed", message: publicErrorMessage(error, "This trade could not be confirmed. Check your wallet before retrying.", "execution_unconfirmed") })).finally(() => {
      if (mounted.current) {
        setBusy(false);
        setPressed(null);
      }
    });
    if (!mounted.current) return;
    if (outcome.status === "traded") {
      // The balances moved: the next estimate is asked afresh.
      estimate.invalidate();
      setConfirmedQuote(quote);
      return;
    }
    if (outcome.status === "pending" && persistent) {
      setSubmitted(outcome);
      return;
    }
    if (outcome.status === "fee_required") {
      setFee({ key, mist: outcome.feeMist });
      if (outcome.payable === false) setFailure({ key, message: outcome.message ?? "Add native SUI to pay the network fee." });
      return;
    }
    if (outcome.status !== "failed") return;
    // Not enough coin, or a wallet that declined or could not sign: nothing was sent, so the same amount may be pressed again.
    const retry = outcome.code === "insufficient_balance" || outcome.code === "rejected" || outcome.code === "sign_failed";
    setFailure({ key, message: outcome.message, retry, cancelled: outcome.code === "rejected" });
    // The quote moved or lapsed: the estimate is asked again, and the next press seals afresh.
    if (outcome.code === "price_moved" || outcome.code === "quote_expired") estimate.refresh({ cancel: true });
  };

  const finishPress = useEffectEvent(() => {
    if (seal === null || locked || sentPress.current === seal.press) return;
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
      endPress(cta.reason ?? PRICE_CHANGED_LINE);
      return;
    }
    if (review === null) void trade(seal, quote);
  });
  useEffect(() => {
    if (seal === null || (sealed.quote === null && sealed.error === null)) return;
    let current = true;
    queueMicrotask(() => {
      if (current) finishPress();
    });
    return () => { current = false; };
  }, [seal, sealed.quote, sealed.error, sealed.nowMs, cta.enabled, cta.action, cta.reason, balanceStatus]);

  const changeField = (next: TradeAmount) => {
    setFailure(null);
    setFee(null);
    onField(next);
  };

  const walletSwitch = sheetWalletSwitch(draftSurface, inCoin, outCoin, atoms, focus, detail, slippageBps, funding);
  const outReading = usesExactBalance && !outLine.known && (trading.sessionPending === true || outRead.status === "loading");
  return { inCoin, outCoin, field, onField: changeField, detail, onDetail, onPick, id, locked, successful, pending, inputRef, scope, panels, quote, summary, rows, rateState, hasQuote: quote?.amount_out != null, routeError, cost: swapFundingCost(inCoin, cost, hidden, funding), warning, review, cta: action, verb, quoteError: funding.canSwitch ? null : shownFailure?.message ?? quoteError, cancelled: !funding.canSwitch && shownFailure?.cancelled === true, flip, press, waiting, balanceKnown, balancePending, inBalanceShown: balance.line.known, inBalancePending: balancePending, outReading, retryBalance, usesExactBalance, walletSwitch };
}

type SwapFormProps = Parameters<typeof useSwapFormControls>[0];
type SwapControls = ReturnType<typeof useSwapFormControls>;

function quietNotice({ warning, review, quoteError, cost, retryBalance }: SwapControls) {
  return !warning && !review && !quoteError && !retryBalance && (!cost || cost === ENTER_AMOUNT_LINE || cost === BALANCE_CHECK_LINE);
}

type NoticeKind = "review" | "warning" | "error" | "cost";

/** Which line the form shows above its action, the most serious first. */
function noticeKind({ warning, review, quoteError }: SwapControls): NoticeKind {
  if (review !== null) return "review";
  if (warning !== null) return "warning";
  return quoteError === null ? "cost" : "error";
}

/** On a short window the pinned action can cover the line above it, so a changed price, a warning or a failure scrolls clear as it appears. */
function useUncoveredNotice(scope: RefObject<HTMLDivElement | null>, kind: NoticeKind | null): void {
  useEffect(() => {
    if (kind === null) return;
    const notice = scope.current?.querySelector("[data-trade-notice]");
    const action = scope.current?.querySelector("[data-trade-action]");
    if (!notice || !action) return;
    const actionTop = action.getBoundingClientRect().top;
    const covered = notice.getBoundingClientRect().bottom > actionTop + 1;
    // A trader who scrolled away keeps their place.
    if (covered && actionTop < window.innerHeight) notice.scrollIntoView({ block: "nearest" });
  }, [scope, kind]);
}

function SwapFooter({ controls, itemized, walletFee, slippageBps, sessionPending, onSlippage }: Readonly<{
  controls: SwapControls; itemized: boolean; walletFee: SwapWalletFee; slippageBps?: number; sessionPending?: boolean;
  /** A coin page's ticket sets its own max slippage, under Trade details. */
  onSlippage?: (bps: number) => void;
}>) {
  const phone = usePhoneLayout();
  const { inCoin, outCoin, field, detail, onDetail, id, successful, pending, quote, summary, rows, rateState, hasQuote,
    cost, warning, review, cta, verb, quoteError, cancelled, press, waiting, balancePending, retryBalance, walletSwitch } = controls;
  const describedBy = swapDescription({ id, balancePending, warning, review, quoteError, cost });
  const quoteId = id + "-facts";
  const description = itemized ? [quoteId, describedBy].filter(Boolean).join(" ") : describedBy;
  const swapAction = <SwapAction describedBy={description} waiting={waiting} sessionPending={sessionPending && !balancePending} cta={pending ? { ...cta, enabled: false, busy: false, label: `${verb}…` } : cta} pending={pending} successful={successful} onPress={press} />;
  const action = walletSwitch ? <WalletFundingSwitch {...walletSwitch} fallback={swapAction} /> : swapAction;
  const quiet = itemized && quietNotice(controls);
  useUncoveredNotice(controls.scope, quiet ? null : noticeKind(controls));
  const notice = <>
    <TradeLine quiet={quiet} cancelled={cancelled} cost={cost} costId={`${id}-cost`} message={quoteError} noticeId={`${id}-notice`} review={review} symbols={[inCoin.symbol, outCoin.symbol]} warning={warning} />
    {retryBalance ? <Button onClick={retryBalance} size="sm" variant="secondary">Retry balance</Button> : null}
  </>;
  if (itemized) {
    return <CoinQuote id={quoteId} facts={coinQuoteFacts({ inCoin, outCoin, quote, walletFee, slippageBps })}
      open={detail} onOpenChange={onDetail} notice={notice} alert={!quiet}
      slippageControl={onSlippage ? <SlippageChoices bps={quote?.slippage_bps ?? slippageBps ?? SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS} disabled={controls.locked} onChange={onSlippage} /> : undefined}>
      <TradeDock docked={phone}>{action}</TradeDock>
    </CoinQuote>;
  }
  return <>
    {notice}
    {action}
    {hasQuote ? <SwapDetails id={id + "-detail"} open={detail} onDetail={onDetail} rows={rows} rate={summary.price}
      rateState={rateState} showRate={showSwapRate(field, inCoin, outCoin)} />
      : walletFee === "wallet" ? <dl className={styles.terms}><div><dt>Network fee</dt><dd>Paid from your SUI</dd></div></dl> : null}
  </>;
}

export function SwapForm(props: SwapFormProps) {
  const { payLabel, flipWord, direction } = swapDirection(props.inCoin, props.outCoin, props.focus ?? null, props.persistent);
  const controls = useSwapFormControls(props, direction !== null);
  const { inCoin, outCoin, field, onField, onPick, id, locked, inputRef, scope, panels, flip,
    balanceKnown, balancePending, inBalanceShown, outReading, usesExactBalance } = controls;
  const pickPreset = (value: string) => {
    const preset = sellPresetAmount(value, inCoin);
    if (!usesExactBalance || preset.mode !== "all") return onField(preset);
    onField(exactMaxAmount(inCoin));
  };

  const presets = <AmountPresets selected={selectedSellPreset(field, inCoin)} disabled={locked || !balanceKnown} onPick={pickPreset} />;
  const footer = <SwapFooter controls={controls} itemized={direction !== null} walletFee={props.walletFee}
    slippageBps={props.slippageBps} sessionPending={props.trading.sessionPending} onSlippage={props.onSlippage} />;
  if (direction !== null) {
    // A coin page's ticket: the same card as every other coin page (CoinTradeCard), side, then order type.
    return <InlineOrders id={id} direction={direction} flip={flip} locked={locked} coin={direction === "sell" ? inCoin : outCoin}
      walletCoins={balanceKnown ? props.walletCoins ?? [inCoin, outCoin] : null}>
      <div className={styles.tradeBody} ref={scope} data-inline-direction={direction} id={`${id}-panel-${direction}`} role="tabpanel" aria-labelledby={`${id}-tab-${direction}`}>
        <CoinPagePair controls={controls} payLabel={payLabel} onPreset={pickPreset} />
        {footer}
      </div>
    </InlineOrders>;
  }
  return (
    <div className={styles.tradeBody} ref={scope}>
      <SwapPair balancePending={balancePending} inBalanceShown={inBalanceShown} outReading={outReading} payLabel={payLabel} flipWord={flipWord} field={field} flip={flip} id={id} inCoin={inCoin} inputRef={inputRef} locked={locked} onField={onField} onPick={onPick} outCoin={outCoin} panels={panels}
        presets={presets} />
      {footer}
    </div>
  );
}

/** A coin page's pay box and receive read-out, in the shared trade card's panels. */
function CoinPagePair({ controls, payLabel, onPreset }: Readonly<{
  controls: ReturnType<typeof useSwapFormControls>; payLabel: string; onPreset: (value: string) => void;
}>) {
  const { inCoin, outCoin, field, onField, onPick, id, locked, inputRef, panels, balanceKnown, balancePending, inBalanceShown, outReading } = controls;
  return <TradePair>
    <TradePanel kind="pay" label={payLabel} labelFor={`${id}-amount`} value={field.typed}
      balance={<TradeBalance id={`${id}-balance`} pending={balancePending && !inBalanceShown} {...balanceParts(panels.inBalance, inCoin.symbol)} />}
      amount={<AmountInput id={id} field={field} inCoin={inCoin} inputRef={inputRef} locked={locked} onField={onField} />}
      coin={<CoinChip coin={inCoin} disabled={locked} aria-label={`Change sell token (${inCoin.symbol})`} onClick={() => onPick("in")} side="in" />}
      usd={<><UsdFigure text={panels.inUsd} />{(field.mode === "all") ? <span className="sr" id={`${id}-mode`}>Whole balance</span> : null}</>}
      presets={<Presets surface="toolbar" aria-label="Amount presets" options={PRESET_OPTIONS} value={selectedSellPreset(field, inCoin) ?? undefined}
        disabled={locked || !balanceKnown} onPick={onPreset} />} />
    <TradePanel kind="receive" label="You get" value={panels.out.text} muted={panels.out.muted} pending={panels.out.pending}
      balance={<TradeBalance pending={outReading} {...balanceParts(panels.outBalance, outCoin.symbol)} />}
      coin={<CoinChip coin={outCoin} disabled={locked} aria-label={`Change receive token (${outCoin.symbol})`} onClick={() => onPick("out")} side="out" />}
      usd={panels.outUsd === null || panels.outUsd === NO_VALUE ? null : panels.outUsd} />
  </TradePair>;
}

const PRESET_OPTIONS = SELL_PRESETS.map(([value, label]) => ({ value, label }));

/** A panel balance ("6,396.63\u00a0JOEY") as the card's figure and unit; null keeps the slot empty. */
function balanceParts(text: string | null, symbol: string) {
  if (text === null) return {};
  text = text.replace(/^Balance\s+/, "");
  const unit = text.endsWith(`\u00a0${symbol}`) ? symbol : null;
  return { figure: unit ? text.slice(0, -symbol.length - 1) : text, unit };
}

/** The pay amount: the native field, its whole-balance mode named to screen readers. */
function AmountInput({ id, field, inCoin, inputRef, locked, onField }: Readonly<{
  id: string; field: TradeAmount; inCoin: WalletCoinView; inputRef: RefObject<HTMLInputElement | null>; locked: boolean; onField: (next: TradeAmount) => void;
}>) {
  return <TextField
    line
    aria-describedby={`${id}-in-usd${(field.mode === "all") ? ` ${id}-mode` : ""}`}
    autoComplete="off"
    data-coin-focus=""
    data-mode={(field.mode === "all") ? "whole" : "typed"}
    disabled={locked}
    id={`${id}-amount`}
    inputMode="decimal"
    {...decimalFieldProps((text) => onField(typedAmount(text, inCoin.decimals)))}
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
function InlineOrders({ id, direction, flip, locked, coin, walletCoins, children }: Readonly<{
  id: string; direction: "buy" | "sell"; flip: () => void; locked: boolean; coin: WalletCoinView;
  /** Null while the wallet's balances are read. */
  walletCoins: readonly WalletCoinView[] | null; children: ReactNode;
}>) {
  const quote = useMarketFigures(coin.coinType)?.quote ?? null;
  const asset = quote ? { symbol: coin.symbol, decimals: coin.decimals, coinType: coin.coinType, quote } : null;
  const orders = useOrderTabs(asset, null, (side) => { if (side !== direction) flip(); });
  const phone = usePhoneLayout();
  const card = (body: ReactNode) => <CoinTradeCard id={id} side={direction} sideLocked={locked} onSide={(next) => { if (next !== direction) flip(); }} modes={orders.tabs}
    className={styles.swapDialog} data-trade-dock={phone || undefined}>{body}</CoinTradeCard>;
  if (!quote || orders.mode === "market" || !orders.market) return card(children);
  const quoteCoin = walletCoinOf(walletCoins, quote.coinType);
  return card(
    <div id={`${id}-panel-${direction}`} role="tabpanel" aria-labelledby={`${id}-tab-${direction}`}>
      <InlineOrderTicket key={`${orders.mode}:${direction}`} phone={phone} id={id} mode={orders.mode} side={direction} market={orders.market}
        balances={walletCoins ? { quote: heldAtoms(walletCoins, quote.coinType), meme: heldAtoms(walletCoins, coin.coinType) } : null}
        payUnit={<OrderUnit coin={direction === "buy" ? quoteCoin : coin} quote={quote} />} receiveUnit={<OrderUnit coin={direction === "buy" ? coin : quoteCoin} quote={quote} />} />
    </div>,
  );
}

const heldAtoms = (coins: readonly WalletCoinView[], coinType: string): bigint => walletCoinOf(coins, coinType)?.atoms ?? 0n;

/** The sheet's list can name one coin twice (a zero preferred SUI as 0x2::sui::SUI beside the wallet's long form): take the held one. */
function walletCoinOf(coins: readonly WalletCoinView[] | null, coinType: string): WalletCoinView | null {
  return coins?.filter((entry) => sameCoin(entry.coinType, coinType)).reduce<WalletCoinView | null>((best, entry) => !best || entry.atoms > best.atoms ? entry : best, null) ?? null;
}

function InlineOrderTicket({ phone, ...props }: Parameters<typeof useOrderTicket>[0] & Readonly<{ phone: boolean }>) {
  return <OrderTicket {...useOrderTicket(props)} dock={(action) => <TradeDock docked={phone}>{action}</TradeDock>} />;
}

/** The coin beside an order amount: the traded coin, or SUI (null). */
function OrderUnit({ coin, quote }: Readonly<{ coin: WalletCoinView | null; quote: OrderQuote }>) {
  return <TradeCoin coin={coin ?? { key: quote.coinType, coinType: quote.coinType, iconUrl: null, round: true, symbol: quote.symbol }} />;
}

/** A row's value, or a same-size placeholder while it is not known yet. */
function RowValue({ row }: Readonly<{ row: TxRow }>) {
  return row.placeholder ? <SkeletonText>{row.value}</SkeletonText> : row.value;
}

function swapDescription({ id, balancePending, warning, review, quoteError, cost }: Pick<ReturnType<typeof useSwapFormControls>, "id" | "balancePending" | "warning" | "review" | "quoteError" | "cost">) {
  return [
    balancePending && `${id}-balance`,
    (warning !== null || review !== null) && `${id}-notice`,
    quoteError === null && cost !== null && `${id}-cost`,
  ].filter(Boolean).join(" ") || undefined;
}

/** Inline trades name both sides only while the coin in focus is part of the pair. */
function swapDirection(input: WalletCoinView, output: WalletCoinView, focus: string | null, inline = false) {
  const action = sideInFocus(focus) ? tradeAction(input, output, focus) : null;
  return { ...sideWords(action), direction: inline && action !== "trade" ? action : null };
}

function SwapPair({ balancePending, inBalanceShown, outReading, payLabel, flipWord, id, field, inCoin, outCoin, locked, onField, inputRef, onPick, panels, flip, presets }: Readonly<{
  balancePending: boolean; inBalanceShown: boolean; outReading: boolean; payLabel: string; flipWord?: string | null; id: string; field: TradeAmount; inCoin: WalletCoinView; outCoin: WalletCoinView; locked: boolean;
  onField: (next: TradeAmount) => void; inputRef: RefObject<HTMLInputElement | null>; onPick: (side: "in" | "out") => void;
  panels: ReturnType<typeof swapPanels>; flip: () => void; presets: ReactNode;
}>) {
  return <>{/* The Swap board's boxes: the label and balance over the amount and its coin, the dollar value under it. */}
      <div className={styles.swapPair}>
        <div className={styles.amt} data-panel="">
          <div className={styles.amtTop}>
            <label htmlFor={`${id}-amount`}>{payLabel}</label>
            <BalanceLine id={`${id}-balance`} pending={balancePending && !inBalanceShown} symbol={inCoin.symbol} text={panels.inBalance} />
          </div>
          <div className={styles.amtRow}>
            <AmountFit value={field.typed}>
              <FieldBoxInput
                line
                aria-describedby={`${id}-in-usd${(field.mode === "all") ? ` ${id}-mode` : ""}`}
                autoComplete="off"
                data-coin-focus=""
                data-mode={(field.mode === "all") ? "whole" : "typed"}
                disabled={locked}
                id={`${id}-amount`}
                inputMode="decimal"
                {...decimalFieldProps((text) => onField(typedAmount(text, inCoin.decimals)))}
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
            {(field.mode === "all") ? <span className="sr" id={`${id}-mode`}>Whole balance</span> : null}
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

function showSwapRate(field: TradeAmount, inCoin: WalletCoinView, outCoin: WalletCoinView) {
  return field.typed.trim() !== "" || (outCoin.key === "usdc" && inCoin.price !== null);
}

/**
 * The collapsed line: the rate, faint while a new amount is asked (it is the last
 * answer's, kept), and none after a failed read (no figure without its quote).
 */
export function SwapDetails({ id, open, onDetail, rows, rate, rateState, showRate }: Readonly<{
  id: string;
  open: boolean;
  onDetail: (open: boolean) => void;
  rows: ReturnType<typeof txRows>;
  rate: ReturnType<typeof txSummary>["price"];
  rateState: "live" | "asking" | "failed";
  showRate: boolean;
}>) {
  return <div className={styles.tx}>
    <DisclosureButton aria-controls={id} aria-expanded={open} className={styles.txSum} onClick={() => onDetail(!open)} variant="ghost">
      {showRate && rateState !== "failed" && rate !== null ? <span className={clsx("num", rateState === "asking" && styles.pending)}>{rate}</span> : "Trade details"}
    </DisclosureButton>
    <Collapse id={id} open={open}><div className={styles.txDetailSpace}><dl className={clsx(styles.terms, styles.txDet)}>
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd className={clsx(row.numeric && "num", row.tone === "warn" && styles.warnT, row.tone === "down" && styles.down) || undefined}><RowValue row={row} /></dd>
        </div>
      ))}
    </dl></div></Collapse>
  </div>;
}

/**
 * The line above the button: why there is no trade, else what the trade costs; its slot keeps one height either way.
 * A failure's code and reference stay visible (docs/errors.md) on a quieter second line under the sentence.
 */
function TradeLine({ quiet, message, cancelled, cost, costId, noticeId, symbols, warning, review }: Readonly<{
  quiet: boolean; message: string | null; cancelled: boolean; cost: string | null; costId: string; noticeId: string; symbols: readonly string[]; warning: string | null; review: string | null;
}>) {
  return (
    <div className={quiet ? "sr" : styles.validationSlot} data-trade-notice="">
      <div id={noticeId} aria-live="polite">
        {warning !== null ? <p className={clsx(styles.status, styles.payoutWarning)}>{warning}</p> : null}
        {review !== null ? <p className={styles.status}>{review}</p> : null}
      </div>
      {message !== null && cancelled ? <p className={styles.status} key="cancelled" role="status"><DiagnosticText message={message} /></p>
        : message !== null ? <p className={styles.status} key="alert" role="alert"><DiagnosticText message={message} /></p> : cost !== null ? <p className={clsx(styles.status, "num")} id={costId}><TickerText symbols={symbols} text={cost} /></p> : null}
    </div>
  );
}

/** The action stays focusable while a quote or transaction is in flight and while success is shown. */
function SwapAction({ cta, successful, pending, onPress, sessionPending, waiting, describedBy }: Readonly<{ waiting: boolean; sessionPending?: boolean; cta: ReturnType<typeof swapCta>; successful: boolean; pending: boolean; onPress: () => void; describedBy: string | undefined }>) {
  const busy = !successful && (cta.busy || cta.quoting || sessionPending || waiting);
  return (
    <>
      <Button
        aria-describedby={describedBy}
        aria-busy={busy || undefined}
        className={clsx(styles.tradeButton, successful && styles.tradeDone)}
        data-trade=""
        disabled={successful || !cta.enabled}
        focusableDisabled={successful || waiting || cta.busy}
        onClick={onPress}
        size="lg"
        variant="primary"
      >
        <SwapActionLabel cta={cta} quoting={cta.quoting === true || waiting} sessionPending={sessionPending} successful={successful} />
      </Button>
      <span className="sr" role="status">{successful ? "Swap successful." : pending ? PENDING_LINE : ""}</span>
    </>
  );
}

/** A balance line: the figure stays on one line, a no-break space keeps the ticker with it, and a long ticker breaks inside itself (the shared ticker class). */
function BalanceLine({ id, pending, text, symbol }: Readonly<{ id?: string; pending?: boolean; text: string | null; symbol: string }>) {
  if (pending) return <span id={id}>Balance <SkeletonLine label="Checking balance" /></span>;
  // The slot stays (empty) so the row never shifts when the read answers.
  if (text === null) return <span id={id} />;
  const figure = text.endsWith(`\u00a0${symbol}`) ? text.slice(0, -symbol.length - 1) : text;
  return (
    <span id={id}>
      <span className={styles.balFigure}>{figure}</span>
      {figure === text ? null : <>{"\u00a0"}<span className="ticker">{symbol}</span></>}
    </span>
  );
}

/** A side's coin chip: the coin, and a press that opens the picker for that side (the shared trigger and its chevron). */

function SwapActionLabel({ cta, quoting, sessionPending, successful }: Readonly<{ cta: ReturnType<typeof swapCta>; quoting: boolean; sessionPending?: boolean; successful: boolean }>) {
  if (successful) return <span className={styles.tradeSuccess}><KnowCheckIcon />Successful</span>;
  if (sessionPending) return <LoadingIndicator label="Restoring session…">Swap</LoadingIndicator>;
  // The action keeps its name; the ring takes its place after 300 ms, and only assistive technology hears the operation.
  if (quoting) return <LoadingIndicator label={FINDING_PRICE}>{cta.label}</LoadingIndicator>;
  if (cta.busy) return <><span className={styles.spin} />{cta.label}</>;
  return cta.label;
}
