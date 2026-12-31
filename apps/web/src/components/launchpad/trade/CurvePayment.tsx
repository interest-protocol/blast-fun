"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import type {
  SocialTradeQuoteRequest,
  SocialTradeQuote,
} from "@blast/core/modules/social/contracts/trades.ts";
import { PaymentCoinSelector } from "#web/components/social/commit/PaymentCoinSelector.tsx";
import { useTradeQuoteQuery } from "#web/components/social/trade/trade-quote-query.ts";
import { tradeQuoteReader } from "#web/components/social/trades/trades-client.ts";
import {
  paymentStatus,
  type PaymentStatus,
} from "#web/components/social/commit/payment-status.ts";
import { requestTradeQuote } from "#web/components/social/trades/trades-client.ts";
import { BALANCE_FAILED, tradeSide } from "#web/components/social/trade/trade-ticket.ts";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { refreshWalletCoinBalance, useWalletCoinBalance, type WalletCoinBalance } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import { useWalletCoins, type WalletCoinsRead } from "#web/components/social/coins/use-wallet.ts";
import { amountWithSymbol, defaultPayCoin, payKeyCoin, sameCoinType, spendableAtoms } from "#web/components/social/coins/pay-route.ts";
import { useSettledPayDefault } from "#web/components/social/coins/use-settled-pay-default.ts";
import { coinTypeName } from "#web/components/social/coins/coin-model.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { TicketFee } from "#web/components/blast-ui/blocks/coin/ticket-fees.ts";
import { routeFees } from "#web/components/social/coins/swap-model.ts";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { useCoinTradeWallet } from "./CoinTradeSignerProvider";
import type { CurveTradeInput } from "./curve-adapter";
import type { Curve } from "./curve-read";
import type { CurveTradeSession } from "./CurveTradeProvider";
import { parseTradeAmount } from "./amount";
import { GAS_SHORT, type PaymentBlock } from "./curve-trade-block";
import { atomsGrouped } from "@blast/core/web/format.ts";

/**
 * Home's ⚡ opening Buy: the wallet coin it pays with (its wallet key) when only that one covers,
 * else the curve's quote coin; any amount is in that coin. A new `seq` sets it again.
 */
export type CurvePayPrefill = Readonly<{ payKey?: string; amount?: string; seq: number }>;

/** Buying a curve coin with any wallet coin, as the rail draws it. */
export type CurvePayment = Readonly<{
  /** The pay coin's picker, on Buy only. */
  control: ReactNode;
  /** The route, its fee and what comes back, under Details. */
  details: readonly FormFact[];
  /** What the route itself costs, for the trade's total. */
  fees: readonly TicketFee[];
  /** The line above the button: Home's pay coin is gone from the wallet. */
  notice: string | null;
  /** Why this payment cannot go through, on the button. */
  block: PaymentBlock | null;
  /** Reads the coin that pays by route, and its price, again. */
  reread: (() => void) | null;
  ready: boolean;
  payment: CurveTradeInput["payment"];
  funding: string | null | undefined;
  payAsset: ReturnType<typeof paymentAsset>;
  payBalance: WalletCoinBalance | undefined;
}>;

/** The route under Details, and its fees for the trade's total; neither before it has a price. */
function routeCosts(route: ReturnType<typeof paymentRoute>, quote: Parameters<typeof routeRows>[0]["quote"] | null, symbol: string | undefined): Pick<CurvePayment, "details" | "fees"> {
  if (!route || !quote) return { details: [], fees: [] };
  return { details: routeRows({ ...route, quote, symbol }), fees: routeFees(quote, "Routing fee") };
}

export function useCurvePayment(
  session: CurveTradeSession,
  curve: Curve | null,
  state: Readonly<{ input: CurveTradeInput; phase: string }>,
  enabled: boolean,
  prefill?: CurvePayPrefill,
): CurvePayment {
  const wallet = useCoinTradeWallet();
  const read = useQuoteReader();
  const accepted = curvePaymentCoin(curve, session.balances?.quote);
  const { selected, setPicked, prefilled } = useCurvePayCoin(session, accepted, state.input.amount, prefill);
  const connected = connectedWallet(wallet);
  const routed = needsPaymentRoute(selected, accepted);
  const held = !["editing", "blocked", "failed", "rejected", "succeeded"].includes(
    state.phase,
  );
  const buy = session.direction === "buy";
  const payingByRoute = buy && routed;
  const payBalance = useCurveRouteBalance(wallet, selected, enabled && payingByRoute);
  const body = paymentRequest(
    routed,
    buy,
    enabled,
    connected,
    selected,
    accepted,
    state.input,
  );
  const snapshot = useTradeQuoteQuery({ read, request: body, held, scope: `curve:${session.launchId}:${wallet?.identity ?? ""}` });
  const refresh = () => snapshot.refresh({ cancel: true });
  const { quote } = snapshot;
  const { status, ready, payment } = curveRoutePayment(routed, snapshot, body, payBalance, selected);
  const [picking, setPicking] = usePicking(held);
  const rereadBalance = useRereadBalance(wallet?.address, selected?.coinType);
  const route = paymentRoute(payingByRoute, selected, accepted);
  const paths = {
    refresh,
    reread: () => {
      rereadBalance();
      refresh();
    },
    pickCoin: () => setPicking(true),
  };
  return {
    control: curvePaymentControl({
      visible: connected && buy,
      held,
      selected,
      accepted,
      open: picking,
      onOpenChange: setPicking,
      onPick: (coin) => {
        setPicked(coin);
        prefilled.dismiss();
        session.controllers.buy.edit({
          ...state.input,
          amount: "",
          payment: undefined,
        });
      },
    }),
    ...routeCosts(ready ? route : null, quote, curve?.symbol),
    ...prefillSaid(
      buy ? prefilled.notice : null,
      route && paymentBlock({ status, quote, selected: route.selected, balance: payBalance, needed: neededAtoms(body) }, paths),
    ),
    reread: route && paths.reread,
    // Until Home's pay coin is found in the wallet, its amount is not in the coin shown.
    ready: !buy || (ready && !prefilled.pending),
    payment,
    funding: paymentFunding(routed, status, quote),
    payAsset: paymentAsset(buy ? selected : null),
    // Max and the over-balance warning use what may pay: a routed SUI payment keeps its gas reserve.
    payBalance: routedPayBalance(payingByRoute, payBalance, selected),
  };
}

/** Whether the pay coin's picker is open; it closes once the wallet is asked, as what is being paid can no longer change. */
function usePicking(held: boolean) {
  const [picking, setPicking] = useState(false);
  if (held && picking) setPicking(false);
  return [picking, setPicking] as const;
}

/** The two coins of a payment that takes a route; null when the curve's own quote coin pays, and on Sell. */
function paymentRoute(payingByRoute: boolean, selected: WalletCoinView | null, accepted: WalletCoinView | null) {
  return payingByRoute && selected && accepted ? { selected, accepted } : null;
}

/** The amount typed, in the pay coin's atoms; 0 while there is none. */
const neededAtoms = (body: SocialTradeQuoteRequest | null) => BigInt(body?.amount_in ?? "0");

function useRereadBalance(address: string | null | undefined, coinType: string | undefined): () => void {
  const queries = useAppQueryClient();
  return () => {
    if (address && coinType) void refreshWalletCoinBalance(queries, address, coinType);
  };
}

/** Asks for the pay coin's price as the viewer of the moment. */
function useQuoteReader() {
  const { getAccessToken } = useSocialViewer();
  const request = useCallback(
    (body: SocialTradeQuoteRequest, signal: AbortSignal) =>
      requestTradeQuote({ getAccessToken: getAccessToken ?? (async () => null), signal }, body),
    [getAccessToken],
  );
  return tradeQuoteReader(request);
}

/** The rail's pay balance: only while Buy pays by route, as `railPayBalance` (SUI keeps its gas reserve). */
export function routedPayBalance(payingByRoute: boolean, balance: WalletCoinBalance, selected: WalletCoinView | null): WalletCoinBalance | undefined {
  return payingByRoute && selected ? railPayBalance(balance, selected.coinType) : undefined;
}

/** The coin Buy pays with (`selectedCurvePayment`): the person's pick, Home's ⚡ coin, the settled routed default, or the quote coin. */
function useCurvePayCoin(session: CurveTradeSession, accepted: WalletCoinView | null, amount: string, prefill: CurvePayPrefill | undefined) {
  const wallet = useCoinTradeWallet();
  const [picked, setPicked] = useState<WalletCoinView | null>(null);
  // Keyed by Home's pay coin, so the read lists it even past the first page or under "hide small".
  const walletCoins = useWalletCoins(prefill?.payKey ?? "");
  const prefilled = usePrefilledPayCoin(session.controllers.buy, prefill, accepted, walletCoins, setPicked, amount);
  const decided = accepted && connectedWallet(wallet)
    ? defaultPayCoin(accepted.coinType, quoteSpendable(accepted, session.balances?.quote), walletCoins.status === "ready" ? walletCoins.coins : null)
    : undefined;
  const routedDefault = useSettledPayDefault(decided, amount.trim() !== "", wallet?.identity ?? "");
  return { selected: selectedCurvePayment(accepted, picked, routedDefault.coin), setPicked, prefilled };
}

const quoteSpendable = (accepted: WalletCoinView, balance: bigint | undefined) => (balance === undefined ? null : routableBalance(accepted.coinType, balance));

/**
 * The coin Buy pays with: the person's pick always; before one, the routed default (the curve's
 * quote coin has nothing to spend), else the quote coin itself.
 */
export function selectedCurvePayment(accepted: WalletCoinView | null, picked: WalletCoinView | null, routedDefault: WalletCoinView | null = null) {
  if (!accepted) return null;
  const chosen = picked ?? routedDefault;
  return !chosen || sameCoinType(chosen.coinType, accepted.coinType) ? accepted : chosen;
}

/** What Buy opens on for Home's ⚡ pay coin: that wallet coin and the amount given in it (empty when none); null when the wallet no longer holds it. */
export function prefilledPayment(prefill: CurvePayPrefill, coins: readonly WalletCoinView[]): Readonly<{ coin: WalletCoinView; amount: string }> | null {
  const coin = prefill.payKey ? payKeyCoin(coins, prefill.payKey) : null;
  return coin ? { coin, amount: prefill.amount ?? "" } : null;
}

/** Home's pay coin is gone from the wallet: said with its figure, so the person knows why Buy is on another coin. */
export function missingPayCoinText(payKey: string): string {
  const name = payKey === "sui" ? "SUI" : payKey === "usdc" ? "USDC" : coinTypeName(payKey);
  return `${name} is no longer in your wallet (0 ${name} held). Choose another coin to pay with.`;
}

type PrefillWalletRead = Pick<WalletCoinsRead, "status" | "coins" | "message" | "retry">;
type BuyEditor = Pick<CurveTradeSession["controllers"]["buy"], "getState" | "edit">;
export type PrefillNoticeContent = Readonly<{ text: string; retry?: () => void }>;

/**
 * Home's ⚡ pay coin, picked as if by hand. A named wallet coin is picked once the wallet's coins are
 * read and Buy's amount becomes the one given in it, or empty; a coin the wallet no longer holds is
 * said with its figure, and a failed read with its error and Try again. Without a named coin, an
 * amount given is in the curve's quote coin, so Buy pays with it (the rail enters that amount);
 * with no amount either, the earlier pick is dropped (the quote coin, or the routed default when
 * that is short) and the amount cleared. No amount is ever read in another coin than it was typed in.
 * A coin the person picks meanwhile wins (`dismiss`), and the missing-coin words go at the first
 * amount typed (`amount`, Buy's amount now), so Buy's own notes show again.
 */
export function usePrefilledPayCoin(buy: BuyEditor, prefill: CurvePayPrefill | undefined, accepted: WalletCoinView | null, read: PrefillWalletRead, pick: (coin: WalletCoinView | null) => void, amount: string) {
  const [seen, setSeen] = useState<number | null>(null);
  const [entered, setEntered] = useState<Readonly<{ amount: string; seq: number }> | null>(null);
  // `armed` once Buy's amount was cleared under the words, so the amount before it never counts as typed.
  const [missing, setMissing] = useState<MissingPayCoin | null>(null);
  const waiting = prefill !== undefined && prefill.seq !== seen;
  const step = waiting ? prefillStep(prefill, accepted, read) : null;
  if (step) {
    setSeen(prefill!.seq);
    setMissing(missingPayCoin(step.missing));
    pick(step.pick);
    if (step.amount !== undefined) setEntered({ amount: step.amount, seq: prefill!.seq });
  } else {
    const next = nextMissingPayCoin(missing, amount);
    if (next !== missing) setMissing(next);
  }
  // Syncs Buy's external controller store, not parent React state: there is nothing to lift.
  useEffect(() => {
    if (entered) enterPrefillAmount(buy, entered.amount);
  }, [buy, entered]);
  const notice = prefillNotice(waiting && prefillReadFailed(prefill, read), read, missing);
  const dismiss = () => {
    setMissing(null);
    if (prefill) setSeen(prefill.seq);
  };
  return { pending: waiting, notice, dismiss };
}

/** The missing-coin words, `armed` once Buy's amount was cleared under them. */
export type MissingPayCoin = Readonly<{ text: string; armed: boolean }>;

/** A new prefill's missing-coin words, not yet armed; null when there are none. */
export function missingPayCoin(text: string | null): MissingPayCoin | null {
  return text === null ? null : { text, armed: false };
}

/**
 * The missing-coin words after Buy's amount changes: armed once the amount is empty, gone at the
 * first amount typed after that; otherwise the same words (the same object).
 */
export function nextMissingPayCoin(missing: MissingPayCoin | null, amount: string): MissingPayCoin | null {
  if (missing && !missing.armed && amount === "") return { ...missing, armed: true };
  if (missing?.armed && amount !== "") return null;
  return missing;
}

/** Whether the wallet read that Home's named pay coin waits on failed. */
export function prefillReadFailed(prefill: CurvePayPrefill | undefined, read: Pick<PrefillWalletRead, "status">): boolean {
  return Boolean(prefill?.payKey) && read.status === "error";
}

/** What the prefill says above Buy's button: a failed wallet read with Try again, else the missing-coin words, else nothing. */
export function prefillNotice(failed: boolean, read: Pick<PrefillWalletRead, "message" | "retry">, missing: MissingPayCoin | null): PrefillNoticeContent | null {
  if (failed) return { text: read.message ?? "Your wallet could not load. Nothing changed.", retry: read.retry };
  return missing === null ? null : { text: missing.text };
}

const EDITABLE_PHASES = ["editing", "blocked", "rejected", "failed"];

/** Enters Home's amount into Buy, clearing any payment, unless Buy is busy (signing, sending or done). */
export function enterPrefillAmount(buy: BuyEditor, amount: string) {
  const current = buy.getState();
  if (!EDITABLE_PHASES.includes(current.phase)) return;
  buy.edit({ ...current.input, amount, payment: undefined });
}

/**
 * What one new prefill does once it can be decided, or null while it waits (the curve or the
 * wallet is still being read): the pick, the amount to enter (undefined: the rail enters it), and
 * the missing-coin words.
 */
function prefillStep(prefill: CurvePayPrefill, accepted: WalletCoinView | null, read: PrefillWalletRead): Readonly<{ pick: WalletCoinView | null; amount?: string; missing: string | null }> | null {
  if (!prefill.payKey) {
    if (!accepted) return null;
    return prefill.amount === undefined ? { pick: null, amount: "", missing: null } : { pick: accepted, missing: null };
  }
  if (read.status !== "ready" && read.status !== "none") return null;
  const opened = read.status === "ready" ? prefilledPayment(prefill, read.coins) : null;
  if (opened) return { pick: opened.coin, amount: opened.amount, missing: null };
  return { pick: null, amount: "", missing: read.status === "none" ? null : missingPayCoinText(prefill.payKey) };
}

function connectedWallet(wallet: ReturnType<typeof useCoinTradeWallet>) {
  return Boolean(wallet?.signedIn && wallet.identity);
}

function useCurveRouteBalance(wallet: ReturnType<typeof useCoinTradeWallet>, selected: WalletCoinView | null, active: boolean) {
  return useWalletCoinBalance(wallet?.address, selected?.coinType ?? "", active && wallet?.network === "mainnet", wallet?.pending);
}

function curveRoutePayment(routed: boolean, snapshot: ReturnType<typeof useTradeQuoteQuery>, body: SocialTradeQuoteRequest | null, balance: WalletCoinBalance, selected: WalletCoinView | null) {
  const { quote, nowMs } = snapshot;
  const quoted = paymentStatus(snapshot, body, nowMs);
  const short = balance.status === "ready" && selected !== null && routableBalance(selected.coinType, balance.atoms) < neededAtoms(body);
  const status = quoted === "ready" && short ? "insufficient-balance" : quoted;
  const ready = !routed || (status === "ready" && balance.status === "ready" && Boolean(quote?.quote_id));
  return { status, ready, payment: routed && ready ? paymentTerms(quote, selected) : undefined };
}

/** What a routed payment may spend of the pay coin's balance: all of it, except SUI keeps its gas reserve. */
export function routableBalance(coinType: string, atoms: bigint): bigint {
  return spendableAtoms({ coinType, atoms });
}

/** The pay coin's balance as the rail uses it for Max and the over-balance warning: what may pay, so SUI's reserve stays. */
export function railPayBalance(balance: WalletCoinBalance, coinType: string): WalletCoinBalance {
  return balance.status === "ready" ? { status: "ready", atoms: routableBalance(coinType, balance.atoms) } : balance;
}

/**
 * The curve payment the estimate uses: undefined when unrouted (the typed
 * amount pays the curve), else the routed quote's `min_out`, null while there
 * is none. A quote refused for balance still prices the route, so an amount
 * above the balance still shows its estimate.
 */
export function paymentFunding(routed: boolean, status: PaymentStatus, quote: SocialTradeQuote | null): string | null | undefined {
  if (!routed) return undefined;
  return status === "ready" || status === "insufficient-balance" ? quote?.min_out ?? null : null;
}

function curvePaymentControl({
  visible,
  held,
  selected,
  accepted,
  open,
  onOpenChange,
  onPick,
}: Readonly<{
  visible: boolean;
  held: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
  selected: WalletCoinView | null;
  accepted: WalletCoinView | null;
  onPick(coin: WalletCoinView): void;
}>) {
  if (!visible || !selected || !accepted) return null;
  return (
    <PaymentCoinSelector
      coins={[]}
      busy={held}
      selected={selected}
      accepted={accepted}
      open={open}
      onOpenChange={onOpenChange}
      onPick={onPick}
    />
  );
}

function paymentRequest(
  routed: boolean,
  buy: boolean,
  enabled: boolean,
  connected: boolean,
  selected: WalletCoinView | null,
  accepted: WalletCoinView | null,
  input: CurveTradeInput,
) {
  if (!routed || !buy || !enabled || !connected) return null;
  return quoteRequest(selected, accepted, input);
}

function quoteRequest(
  selected: WalletCoinView | null,
  accepted: WalletCoinView | null,
  input: CurveTradeInput,
): SocialTradeQuoteRequest | null {
  if (!selected || !accepted) return null;
  const amount = parseTradeAmount(input.amount, selected.decimals);
  if (!amount.ok) return null;
  return {
    in_coin: selected.coinType,
    out_coin: accepted.coinType,
    amount_in: amount.atomic.toString(),
    slippage_bps: Number(input.slippageBps),
    side: tradeSide(selected.coinType, accepted.coinType),
  };
}

/** Home's pay coin first: a coin gone from the wallet, or a wallet that did not load, whose retry is the button. */
function prefillSaid(notice: PrefillNoticeContent | null, block: PaymentBlock | null): Pick<CurvePayment, "notice" | "block"> {
  return { notice: notice?.text ?? null, block: notice?.retry ? { reason: "Your coins didn’t load. Try again", fix: notice.retry } : block };
}

/** Why paying with another coin cannot go through, in the button's words; null while its price is read or once it is ready. */
export function paymentBlock({ status, quote, selected, balance, needed }: Readonly<{
  status: PaymentStatus;
  quote: Pick<SocialTradeQuote, "balance_failure"> | null;
  selected: Pick<WalletCoinView, "coinType" | "symbol" | "decimals">;
  balance: WalletCoinBalance;
  /** The amount typed, in the pay coin's atoms; 0 while there is none. */
  needed: bigint;
}>, { refresh, reread, pickCoin }: Readonly<{
  refresh: () => void;
  /** The pay coin's balance and price: a wallet topped up meanwhile is never stuck. */
  reread: () => void;
  pickCoin: () => void;
}>): PaymentBlock | null {
  if (balance.status === "unavailable") return balance.retry && { reason: BALANCE_FAILED, fix: balance.retry };
  const held = balance.status === "ready" ? balance.atoms : null;
  if (held !== null && needed > routableBalance(selected.coinType, held)) {
    const kept = held - routableBalance(selected.coinType, held);
    // The wallet covers the amount, but then nothing is left for the network fee.
    const reason = needed <= held ? `Keep ${amountWithSymbol(kept, selected.decimals, selected.symbol)} for the network fee` : `Not enough ${selected.symbol}`;
    return { reason, tone: "wrong", short: true, goTo: reread };
  }
  switch (status) {
    case "insufficient-balance":
      if (quote?.balance_failure?.reason === "gas") return { ...GAS_SHORT, goTo: refresh };
      return { reason: `Not enough ${selected.symbol}`, tone: "wrong", short: true, goTo: reread };
    case "no-route":
    case "unsupported":
      return { reason: `Can’t pay with ${selected.symbol}. Pick another coin`, tone: "wrong", goTo: pickCoin };
    case "temporary-error":
      return { reason: "Price didn’t load. Try again", fix: refresh };
    case "expired":
      return { reason: "Get a new price", fix: refresh };
    default:
      return null;
  }
}

/** What a payment in another coin does, once its price is ready. */
function routeRows({ quote, selected, accepted, symbol }: Readonly<{ quote: SocialTradeQuote; selected: WalletCoinView; accepted: WalletCoinView; symbol?: string }>): FormFact[] {
  const fee = BigInt(quote.blast_fee_amount ?? "0");
  return [
    { label: "Payment", value: `${selected.symbol} → ${accepted.symbol} → ${symbol}` },
    { label: "Swap and buy", value: "Complete together" },
    ...(fee > 0n ? [{ label: "Routing fee", value: `${atomsGrouped(fee, accepted.decimals)} ${accepted.symbol}` }] : []),
    { label: `Extra ${accepted.symbol}`, value: "Comes back" },
  ];
}

function curvePaymentCoin(
  curve: Curve | null,
  balance?: bigint,
): WalletCoinView | null {
  return curve
    ? {
        key: curve.quote.coinType,
        coinType: curve.quote.coinType,
        symbol: curve.quote.symbol,
        name: curve.quote.symbol,
        decimals: curve.quote.decimals,
        atoms: balance ?? BigInt(0),
        amount: 0,
        price: null,
        value: null,
        iconUrl: curve.quote.iconUrl,
        round: true,
        presale: null,
      }
    : null;
}

function paymentTerms(
  quote: SocialTradeQuote | null,
  selected: WalletCoinView | null,
): CurveTradeInput["payment"] {
  if (!quote?.quote_id || !quote.min_out || !quote.expires_at_ms || !selected)
    return undefined;
  return {
    coinType: selected.coinType,
    symbol: selected.symbol,
    decimals: selected.decimals,
    quoteId: quote.quote_id,
    quoteAmount: quote.min_out,
    expiresAtMs: quote.expires_at_ms,
  };
}

function paymentAsset(selected: WalletCoinView | null) {
  if (!selected) return null;
  return {
    symbol: selected.symbol,
    decimals: selected.decimals,
    quote: {
      coinType: selected.coinType,
      symbol: selected.symbol,
      decimals: selected.decimals,
      iconUrl: selected.iconUrl,
    },
  };
}

function needsPaymentRoute(
  selected: WalletCoinView | null,
  accepted: WalletCoinView | null,
): boolean {
  return Boolean(
    selected && accepted && selected.coinType !== accepted.coinType,
  );
}
