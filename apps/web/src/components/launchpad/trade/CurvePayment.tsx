"use client";

import { useCallback, useEffect, useState } from "react";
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
import { tradeSide } from "#web/components/social/trade/trade-ticket.ts";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { useWalletCoinBalance, type WalletCoinBalance } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import { useWalletCoins } from "#web/components/social/coins/use-wallet.ts";
import { defaultPayCoin, payKeyCoin, useSettledPayDefault } from "#web/components/social/coins/pay-default.ts";
import { amountWithSymbol, sameCoinType, spendableAtoms } from "#web/components/social/coins/pay-route.ts";
import { SUI_FEE_RESERVE_ATOMS } from "#web/components/social/coins/coin-model.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import {
  SkeletonBox,
  SkeletonRegion,
} from "#web/components/blast-ui/Skeleton.tsx";
import { useCoinTradeWallet } from "./CoinTradeSignerProvider";
import type { CurveTradeInput } from "./curve-adapter";
import type { Curve } from "./curve-read";
import type { CurveTradeSession } from "./CurveTradeProvider";
import { parseTradeAmount } from "./amount";
import { atomsGrouped } from "@blast/core/web/format.ts";

/**
 * Home's ⚡ opening Buy: the wallet coin it pays with (its wallet key) when only that one covers,
 * else the curve's quote coin; any amount is in that coin. A new `seq` sets it again.
 */
export type CurvePayPrefill = Readonly<{ payKey?: string; amount?: string; seq: number }>;

export function useCurvePayment(
  session: CurveTradeSession,
  curve: Curve | null,
  state: Readonly<{ input: CurveTradeInput; phase: string }>,
  enabled: boolean,
  prefill?: CurvePayPrefill,
) {
  const wallet = useCoinTradeWallet();
  const viewer = useSocialViewer();
  const accepted = curvePaymentCoin(curve, session.balances?.quote);
  const [picked, setPicked] = useState<WalletCoinView | null>(null);
  const walletCoins = useWalletCoins();
  const coins = walletCoins.status === "ready" ? walletCoins.coins : null;
  const prefilled = usePrefilledPayCoin(session, prefill, accepted, walletCoins.status === "loading" ? null : walletCoins.coins, setPicked);
  const routedDefault = useSettledPayDefault(
    accepted && connectedWallet(wallet) ? defaultPayCoin(accepted.coinType, session.balances?.quote ?? null, coins) : undefined,
    state.input.amount.trim() !== "",
  );
  const selected = selectedCurvePayment(accepted, picked, routedDefault);
  const connected = connectedWallet(wallet);
  const routed = needsPaymentRoute(selected, accepted);
  const held = !["editing", "blocked", "failed", "rejected", "succeeded"].includes(
    state.phase,
  );
  const getAccessToken = viewer.getAccessToken;
  const request = useCallback(
    (body: SocialTradeQuoteRequest, signal: AbortSignal) =>
      requestTradeQuote(
        { getAccessToken: getAccessToken ?? (async () => null), signal },
        body,
      ),
    [getAccessToken],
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
  const snapshot = useTradeQuoteQuery({ read: tradeQuoteReader(request), request: body, held, scope: `curve:${session.launchId}:${wallet?.identity ?? ""}` });
  const refresh = () => snapshot.refresh({ cancel: true });
  const { quote } = snapshot;
  const { status, ready, payment } = curveRoutePayment(routed, snapshot, body, payBalance, selected);
  const heldNotice = useBuyNotice(buy, buyNoticeOf(payingByRoute, ready, status, quote));
  return {
    control: curvePaymentControl({
      visible: connected && buy,
      held,
      selected,
      accepted,
      onPick: (coin) => {
        setPicked(coin);
        session.controllers.buy.edit({
          ...state.input,
          amount: "",
          payment: undefined,
        });
      },
    }),
    note: (
      <CurvePaymentNotice
        visible={payingByRoute}
        status={status}
        quote={quote}
        selected={selected}
        accepted={accepted}
        symbol={curve?.symbol}
        balance={payBalance.status === "ready" ? payBalance.atoms : null}
        refresh={refresh}
      />
    ),
    // Until Home's pay coin is found in the wallet, its amount is not in the coin shown.
    ready: !buy || (ready && !prefilled.pending),
    // Buy's notice, unseen, for the Sell side to hold its space (TradeRail places it on desktop only).
    held: !buy && heldNotice && selected && accepted
      ? <PaymentNote status={heldNotice.status} quote={heldNotice.quote} selected={selected} accepted={accepted} symbol={curve?.symbol} refresh={noop} />
      : null,
    payment,
    funding: paymentFunding(routed, status, quote),
    payAsset: paymentAsset(buy ? selected : null),
    payBalance: payingByRoute ? payBalance : undefined,
  };
}

const noop = () => undefined;

export type BuyNotice = Readonly<{ status: PaymentStatus; quote: SocialTradeQuote | null }>;

/** The notice Buy draws above its button, or null: none when paid directly, ready (it moves into the details) or idle (it draws nothing). */
export function buyNoticeOf(payingByRoute: boolean, ready: boolean, status: PaymentStatus, quote: SocialTradeQuote | null): BuyNotice | null {
  return payingByRoute && !ready && status !== "idle" ? { status, quote } : null;
}

/**
 * The next notice to hold for Sell: on Buy it follows what Buy draws, updating only when its wording would
 * change (the status, or why the balance falls short), so a fresh quote object never re-renders it; on
 * Sell it stays.
 */
export function nextBuyNotice(last: BuyNotice | null, buy: boolean, shown: BuyNotice | null): BuyNotice | null {
  if (!buy || noticeWording(last) === noticeWording(shown)) return last;
  return shown;
}

/** What a held (never ready) notice's text depends on. */
function noticeWording(notice: BuyNotice | null) {
  return notice && `${notice.status}:${notice.quote?.balance_failure?.reason ?? ""}`;
}

/** Buy's notice, kept while the trader is on Sell so that side can hold its space. */
function useBuyNotice(buy: boolean, shown: BuyNotice | null): BuyNotice | null {
  const [last, setLast] = useState<BuyNotice | null>(null);
  const next = nextBuyNotice(last, buy, shown);
  if (next !== last) setLast(next);
  return next;
}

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

/**
 * Home's ⚡ pay coin, picked as if by hand: the named wallet coin once the wallet's coins are read
 * (Buy's amount becomes the one given in it, or empty), else the curve's quote coin, whose amount
 * the rail enters itself. A coin the wallet no longer holds leaves Buy on the quote coin. `coins`
 * is null while the wallet is still being read.
 */
function usePrefilledPayCoin(session: CurveTradeSession, prefill: CurvePayPrefill | undefined, accepted: WalletCoinView | null, coins: readonly WalletCoinView[] | null, pick: (coin: WalletCoinView) => void) {
  const [seen, setSeen] = useState<number | null>(null);
  const [entered, setEntered] = useState<Readonly<{ amount: string; seq: number }> | null>(null);
  const waiting = prefill !== undefined && prefill.seq !== seen;
  if (waiting && !prefill.payKey && accepted) {
    // An amount in the quote coin: an earlier pick of another coin must not reinterpret it.
    setSeen(prefill.seq);
    pick(accepted);
  } else if (waiting && prefill.payKey && coins !== null) {
    const opened = prefilledPayment(prefill, coins);
    setSeen(prefill.seq);
    if (opened) {
      pick(opened.coin);
      setEntered({ amount: opened.amount, seq: prefill.seq });
    }
  }
  const buy = session.controllers.buy;
  useEffect(() => {
    if (!entered) return;
    const current = buy.getState();
    if (!["editing", "blocked", "rejected", "failed"].includes(current.phase)) return;
    buy.edit({ ...current.input, amount: entered.amount, payment: undefined });
  }, [buy, entered]);
  return { pending: waiting };
}

function connectedWallet(wallet: ReturnType<typeof useCoinTradeWallet>) {
  return Boolean(wallet?.signedIn && wallet.identity);
}

function useCurveRouteBalance(wallet: ReturnType<typeof useCoinTradeWallet>, selected: WalletCoinView | null, active: boolean) {
  return useWalletCoinBalance(wallet?.address, selected?.coinType ?? "", active && wallet?.network === "mainnet", wallet?.pending);
}

function curveRoutePayment(routed: boolean, snapshot: ReturnType<typeof useTradeQuoteQuery>, body: SocialTradeQuoteRequest | null, balance: WalletCoinBalance, selected: WalletCoinView | null) {
  const { quote, nowMs } = snapshot;
  const quoted = paymentStatus(snapshot, nowMs);
  const short = balance.status === "ready" && selected !== null && routableBalance(selected.coinType, balance.atoms) < BigInt(body?.amount_in ?? "0");
  const status = quoted === "ready" && short ? "insufficient-balance" : quoted;
  const ready = !routed || (status === "ready" && balance.status === "ready" && Boolean(quote?.quote_id));
  return { status, ready, payment: routed && ready ? paymentTerms(quote, selected) : undefined };
}

/** What a routed payment may spend of the pay coin's balance: all of it, except SUI keeps its gas reserve. */
export function routableBalance(coinType: string, atoms: bigint): bigint {
  return spendableAtoms({ coinType, atoms });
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
  onPick,
}: Readonly<{
  visible: boolean;
  held: boolean;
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
      purchase={false}
      inField
      onPick={onPick}
    />
  );
}

function CurvePaymentNotice({
  visible,
  selected,
  accepted,
  ...props
}: Readonly<{
  visible: boolean;
  selected: WalletCoinView | null;
  accepted: WalletCoinView | null;
}> &
  Omit<Parameters<typeof PaymentNote>[0], "selected" | "accepted">) {
  if (!visible || !selected || !accepted) return null;
  return <PaymentNote {...props} selected={selected} accepted={accepted} />;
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

function PaymentNote({
  status,
  quote,
  selected,
  accepted,
  symbol,
  balance = null,
  refresh,
}: Readonly<{
  status: PaymentStatus;
  quote: SocialTradeQuote | null;
  selected: WalletCoinView;
  accepted: WalletCoinView;
  symbol?: string;
  /** The pay coin's balance, for the figures of a SUI payment short only because of the gas reserve. */
  balance?: bigint | null;
  refresh(): void;
}>) {
  if (status === "quoting")
    return (
      <SkeletonRegion label="Finding payment route">
        <SkeletonBox />
      </SkeletonRegion>
    );
  if (status === "no-route" || status === "unsupported")
    return (
      <p role="status">
        No route from {selected.symbol} to {accepted.symbol} for this amount.
        Choose another coin or amount.
      </p>
    );
  if (status === "ready" && quote) {
    const fee = BigInt(quote.blast_fee_amount ?? "0");
    return (
      <p role="status">
        {selected.symbol} → {accepted.symbol} → {symbol}. Swap and buy complete
        together.{" "}
        {fee > BigInt(0)
          ? `Routing fee ${atomsGrouped(fee, accepted.decimals)} ${accepted.symbol}. `
          : ""}
        Extra {accepted.symbol} returns to your wallet.
      </p>
    );
  }
  if (status === "idle") return null;
  return (
    <p role="alert">
      {status === "insufficient-balance"
        ? quote?.balance_failure?.reason === "gas"
          ? "Not enough SUI for the network fee."
          : shortText(selected, balance)
        : "Payment quote unavailable or expired."}{" "}
      <KitButton size="sm" onClick={refresh}>
        Refresh quote
      </KitButton>
    </p>
  );
}

/** Why the pay coin falls short. SUI says what may go and what stays for gas, since the balance shown is more than that. */
export function shortText(selected: Pick<WalletCoinView, "coinType" | "symbol" | "decimals">, balance: bigint | null): string {
  if (balance === null || !sameCoinType(selected.coinType, SUI_COIN_TYPE)) return `Not enough ${selected.symbol} for this payment.`;
  const routable = amountWithSymbol(routableBalance(selected.coinType, balance), selected.decimals, selected.symbol);
  return `Not enough ${selected.symbol} for this payment: up to ${routable} can pay, ${amountWithSymbol(SUI_FEE_RESERVE_ATOMS, selected.decimals, selected.symbol)} stays for gas.`;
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
