"use client";

/*
 * The Swap dialog's controls for a coin on its bonding curve: the coin page's curve controller
 * (`CurveTradeProvider`, the path quick buy drives) instead of the swap's quotes. The get line is the
 * SDK preview from the last curve read; the press submits on the curve and confirms in the wallet.
 *
 * Requests: the curve read when it mounts (one launch object, and the wallet's two balances once a
 * wallet is attached), again after a trade; each press reads fresh, simulates and signs once.
 * Typing asks nothing: the estimate is computed in the browser.
 */
import { use, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";

import { amtExact } from "@blast/core/web/exact-amount.ts";
import { minimumOut } from "@blast/core/lib/bps.ts";
import { useLaunchpadChain } from "#web/components/launchpad/trade/use-launchpad-chain.ts";
import { CoinTradeSignerProvider, useCoinTradeWallet } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeProvider, useCurveTrade } from "#web/components/launchpad/trade/CurveTradeProvider.tsx";
import { useLiveCurve } from "#web/components/launchpad/trade/use-live-curve.ts";
import { useTradeQuestions } from "#web/components/launchpad/trade/use-open-trade.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import { parseTradeAmount } from "#web/components/launchpad/trade/amount.ts";
import type { QuoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import { askedMaxFee, curveQuoteRows, curveRate, walletMaxFee } from "#web/components/launchpad/trade/curve-quote-rows.ts";
import { indicativeEstimate } from "#web/components/launchpad/trade/curve-trade-rail-model.ts";
import type { CurveTradeInput } from "#web/components/launchpad/trade/curve-adapter.ts";
import type { Curve } from "#web/components/launchpad/trade/curve-read.ts";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { SWAP_SUCCESS_MS } from "../../coins/SwapForm.tsx";
import { flippedField } from "../../coins/swap-model.ts";
import { useQuoteUsd } from "../../prices/use-quote-usd.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import type { TradeAmount } from "../../trade/trade-ticket.ts";
import { curveAmount, curveAssetMatches, curveControls, curvePairMatchesQuote, curvePays, curveUsd, quoteCoinOf, type CurveControlsInput, type CurveDirection, type CurveEstimate } from "./swap-curve-model.ts";
import type { SwapControls, SwapPair } from "./swap-dialog-model.ts";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

type CurveSwapProps = Readonly<{
  launchId: string;
  direction: CurveDirection;
  /** The coin on its curve (the one bought or sold). */
  coin: WalletCoinView;
  pair: SwapPair;
  field: TradeAmount;
  slippageBps: number | null;
  active: boolean;
  onReset: () => void;
  /** The curve was read: its quote coin, and whether it still trades (a migrated coin goes to the swap). */
  onCurve: (curve: Curve) => void;
  onFlip: (next: TradeAmount) => void;
  onEnd: (end: SwapTradeEnd) => void;
  retryRoute: (() => void) | null;
  children: (controls: SwapControls) => ReactNode;
}>;

/** Mounts the curve controller for one launch and hands the dialog its controls. */
export function CurveSwap(props: CurveSwapProps) {
  const setup = use(CurveTradeSetupContext);
  const config = setup?.availability.status === "available" ? setup.availability.config : null;
  if (!setup || !config) return null;
  return <CurveSwapMount {...props} config={config} connection={setup.connection} />;
}

function CurveSwapMount({ config, connection, ...props }: CurveSwapProps & Readonly<{
  config: Parameters<typeof useLaunchpadChain>[0];
  connection: Readonly<{ privyAppId: string | null; nonce: string }>;
}>) {
  const chain = useLaunchpadChain(config);
  return (
    <CoinTradeSignerProvider network={config.network} nonce={connection.nonce} privyAppId={connection.privyAppId}>
      <CurveTradeProvider chain={chain} coinIconUrl={props.coin.iconUrl} displayBalances={props.active} launchId={props.launchId} onInvalidate={keepLive} showPendingReceipt>
        <CurveSwapControls {...props} />
      </CurveTradeProvider>
    </CoinTradeSignerProvider>
  );
}

/** The screen's reads follow the market feed and the portfolio on their own; the session refreshes its own. */
function keepLive() {}

function CurveSwapControls({ direction, pair, field, slippageBps, active, coin, onCurve, onFlip, onEnd, onReset, retryRoute, children }: CurveSwapProps) {
  const viewer = useSocialViewer();
  const signIn = useOpenSignIn();
  const signers = useLaunchpadSigners();
  const wallet = useCoinTradeWallet();
  const session = useCurveTrade();
  useLiveCurve(session, direction, active);
  const controller = session.controllers[direction];
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  const { refreshing, updated } = useRefreshRefusedQuote(session, controller, state);
  const read = selectedCurveRead(session.curve, coin.coinType);
  const curve = read.status === "ok" ? read.curve : null;
  const bps = slippageBps === null ? null : BigInt(slippageBps);
  const quote = activeQuoteCoin(curve);
  const matches = curve !== null && quote !== null && curvePairMatchesQuote(pair, direction, quote.coinType, curve.launch.memeType);
  const payType = pair.pay.coinType;
  const getType = pair.get?.coinType;
  const paidDecimals = payDecimals(curve, direction, pair);
  const amount = curveAmount(field, { atoms: pair.pay.atoms, decimals: paidDecimals });

  const syncCurve = useEffectEvent((readyCurve: Curve) => onCurve(readyCurve));
  useEffect(() => {
    // A chain refresh cannot replace the pair or controller during an unresolved trade.
    if (active && curve !== null && EDITABLE_PHASES.has(controller.getState().phase)) {
      // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent -- The controller owns when changing the pair or leaving the curve is safe.
      syncCurve(curve);
    }
  }, [active, curve, payType, getType, controller, state.phase]);

  // The controller follows the typed amount while nothing is in flight or done.
  useEffect(() => {
    const current = controller.getState();
    if (bps === null || !matches || !EDITABLE_PHASES.has(current.phase)) return;
    if (current.input.amount === amount && current.input.direction === direction && current.input.slippageBps === bps) return;
    controller.edit({ ...current.input, direction, amount, slippageBps: bps });
  }, [controller, direction, amount, bps, matches]);

  const { moved, clearMoved } = useQuickBuySigning(controller, state);
  useEndOnce(state, pair, onEnd);
  const clearAmount = useEffectEvent(onReset);
  useEffect(() => {
    if (!active || state.phase !== "succeeded") return;
    const timer = setTimeout(() => {
      controller.edit({ launchId: state.input.launchId, direction, amount: "", slippageBps: state.input.slippageBps });
      clearAmount();
    }, SWAP_SUCCESS_MS);
    return () => clearTimeout(timer);
  }, [active, controller, direction, state]);

  const parsed = parseTradeAmount(amount, paidDecimals);
  const amountAtoms = parsed.ok ? parsed.atomic : null;
  const settled = matches && !refreshing;
  const estimate = settled ? curveEstimate(curve, direction, amountAtoms, bps) : null;
  const balance = payBalance(session.balances, read, direction, pair);
  const walletPending = balance === null && (wallet?.pending === true || session.balancesPending === true);
  const rate = useQuoteUsd(curve?.quote.coinType ?? null);

  const questions = useTradeQuestions({
    last: session.lastTrade ?? null, side: direction, changed: moved || updated, fee: askedMaxFee(state), forgetFee: () => controller.edit({ ...state.input, minimumOut: undefined, maxFeeMist: undefined, beside: undefined }),
    terms: [wallet?.identity, payType, getType, amount, bps?.toString()],
  });

  const base = curveControls({
    pair, direction, signedIn: viewer.signedIn,
    refusal: parsed.ok ? null : parsed.reason, amountAtoms, balance, walletPending,
    curve: curveStatus(read),
    estimate, unpriced: isUnpriced(settled, amountAtoms, bps, estimate), state, lastTrade: session.lastTrade ?? null, repeatQuestion: questions.question, moved: moved || updated,
    rows: estimatedRows({ curve, input: { ...state.input, direction, amount }, slippageBps: bps, estimate, signers, maxFeeMist: walletMaxFee(state), pays: curvePays(field, amount, direction, pair.pay.symbol) }),
  });
  const usd = curve === null ? null : curveUsd(direction === "buy" ? amountAtoms : estimate?.out ?? null, curve.quote.decimals, rate);
  const outDecimals = pair.get?.decimals ?? 0;

  const controls: SwapControls = {
    ...base,
    curveMinimumOut: estimate?.min,
    curveQuote: quote === null ? undefined : { side: direction === "buy" ? "pay" : "get", coinType: quote.coinType },
    inCoin: balance === null ? pair.pay : { ...pair.pay, atoms: balance },
    inBalanceShown: balance !== null,
    inBalancePending: walletPending,
    usesExactBalance: balance !== null,
    panels: { inUsd: usd, out: base.out, outUsd: usd },
    press: (acceptedMinimumOut) => {
      if (!viewer.signedIn) {
        signIn();
        return;
      }
      if (!base.cta.enabled || bps === null || !matches || acceptedMinimumOut === undefined) return;
      const current = controller.getState();
      if (!EDITABLE_PHASES.has(current.phase)) return;
      const agreed = questions.press(acceptedMinimumOut);
      if (agreed === null) return;
      clearMoved();
      controller.edit({
        ...current.input,
        direction,
        amount,
        slippageBps: bps,
        ...agreed,
      });
      controller.submit({ confirmInWallet: true });
    },
    flip: () => {
      clearMoved();
      onFlip(flippedField(estimate?.out ?? null, outDecimals));
    },
  };
  return children(withRetry(controls, { read, retryRoute }));
}

/** A curve that could not be read is asked for again from the button. */
function withRetry(controls: SwapControls, { read, retryRoute }: Readonly<{ read: SelectedCurveRead; retryRoute: (() => void) | null }>): SwapControls {
  if (read.status === "ok" || read.status === "reading" || controls.locked || retryRoute === null) return controls;
  return { ...controls, cta: { label: "Retry", enabled: true, busy: false, action: "retry" }, press: retryRoute };
}

type Controller = ReturnType<typeof useCurveTrade>["controllers"]["buy"];
type State = ReturnType<Controller["getState"]>;
const EDITABLE_PHASES: ReadonlySet<State["phase"]> = new Set(["editing", "blocked", "failed", "rejected"]);

/** A refused minimum needs a fresh read and a new press against the updated quote. */
function useRefreshRefusedQuote({ curveGeneration, refresh }: Session, controller: Controller, state: State) {
  const [request, setRequest] = useState<Readonly<{ refusal: State; generation: number }> | null>(null);
  useEffect(() => {
    let active = true;
    let lastRefusal: State | null = null;
    const reconcileRefusal = () => {
      const current = controller.getState();
      if (!active || current === lastRefusal || !needsQuoteRefresh(current)) return;
      lastRefusal = current;
      setRequest({ refusal: current, generation: refresh() });
    };
    const stop = controller.subscribe(reconcileRefusal);
    // Switching directions can return to a refusal that was already present when we subscribed.
    queueMicrotask(reconcileRefusal);
    return () => {
      active = false;
      stop();
    };
  }, [controller, refresh]);
  const requested = request?.refusal === state;
  const refreshing = (needsQuoteRefresh(state) && !requested) || (request !== null && curveGeneration < request.generation);
  return { refreshing, updated: requested && !refreshing };
}

function needsQuoteRefresh(state: State): boolean {
  return state.phase === "blocked" && state.block.code === "ineligible" && state.input.minimumOut !== undefined;
}

/** Signing as quick buy does: the session's first wallet, confirmed in the wallet; a moved price stops the press. */
function useQuickBuySigning(controller: Controller, state: State) {
  const signers = useLaunchpadSigners();
  const [reviewed, setReviewed] = useState<number | null>(null);
  if (state.phase === "review" && reviewed !== state.attempt) setReviewed(state.attempt);
  const chosen = useRef(-1);
  useEffect(() => {
    if (state.phase === "choosing-signer" && chosen.current !== state.attempt && signers.kinds[0]) {
      chosen.current = state.attempt;
      controller.chooseSigner(signers.kinds[0]);
    }
    if (state.phase === "review") controller.cancel();
  }, [state, signers, controller]);
  // Cancelling a review returns to editing on the next attempt.
  return { moved: reviewed !== null && state.phase === "editing" && state.attempt === reviewed + 1, clearMoved: () => setReviewed(null) };
}

/** Tells the dialog once per digest that the trade filled. */
function useEndOnce(state: State, pair: SwapPair, onEnd: (end: SwapTradeEnd) => void) {
  const ended = useRef<string | null>(null);
  const onEndRef = useRef(onEnd);
  useEffect(() => {
    onEndRef.current = onEnd;
  }, [onEnd]);
  useEffect(() => {
    if (state.phase !== "succeeded" || ended.current === state.digest || pair.get === null) return;
    ended.current = state.digest;
    onEndRef.current({ status: "traded", inCoin: pair.pay, outCoin: pair.get });
  }, [state, pair]);
}

type Session = ReturnType<typeof useCurveTrade>;

/** The other side is constrained only while the matching launch still uses the curve. */
function activeQuoteCoin(curve: Curve | null): WalletCoinView | null {
  return curve === null || curve.launch.lifecycle === "Migrated" ? null : quoteCoinOf(curve.launch.quoteType, []);
}

/** The paid coin's decimals: the curve's quote coin on a buy, the curve coin on a sell. */
function payDecimals(curve: Curve | null, direction: CurveDirection, pair: SwapPair): number {
  if (curve === null) return pair.pay.decimals;
  return direction === "buy" ? curve.quote.decimals : curve.decimals;
}

/** The paid coin's balance from the curve session, else the wallet's list, else unknown. */
function payBalance(balances: Session["balances"], read: SelectedCurveRead, direction: CurveDirection, pair: SwapPair): bigint | null {
  const held = balances === null || read.status !== "ok" ? null : direction === "buy" ? balances.quote : balances.meme;
  return held ?? (pair.pay.atoms > 0n ? pair.pay.atoms : null);
}

type SelectedCurveRead = Session["curve"] | Readonly<{ status: "mismatch" }>;

function selectedCurveRead(read: Session["curve"], coinType: string): SelectedCurveRead {
  if (read.status === "ok" && !curveAssetMatches(coinType, read.curve.launch.memeType)) return { status: "mismatch" };
  return read;
}

function curveStatus(read: SelectedCurveRead): CurveControlsInput["curve"] {
  if (read.status === "ok") return { status: "ok", live: read.curve.launch.lifecycle === "Live" };
  return { status: read.status };
}

/** What the trade gives and costs. Without an estimate there is nothing to give, so nothing it pays either. */
function estimatedRows({ curve, input, slippageBps, estimate, signers, maxFeeMist, pays }: Readonly<{
  curve: Curve | null; input: CurveTradeInput; slippageBps: bigint | null; estimate: CurveEstimate | null;
  signers: ReturnType<typeof useLaunchpadSigners>; maxFeeMist: bigint | undefined; pays: QuoteRows["pays"];
}>): QuoteRows {
  const { amount, direction } = input;
  const priced = estimate !== null && curve !== null && slippageBps !== null;
  const indicative = priced ? indicativeEstimate(curve, { ...input, slippageBps }, direction) : null;
  return {
    ...curveQuoteRows({
      estimate: indicative, asset: curve, direction,
      rate: curveRate(amount, curve, curve, direction, estimate?.out ?? null, indicative?.refund), slippageBps, signers, maxFeeMist, priceChanged: false,
    }),
    pays: priced ? pays : null,
  };
}

/** The curve, once settled, gives no price for a whole amount and a slippage. */
function isUnpriced(settled: boolean, atoms: bigint | null, slippageBps: bigint | null, estimate: CurveEstimate | null): boolean {
  return settled && atoms !== null && slippageBps !== null && estimate === null;
}

/** The SDK preview for the amount on the last curve read: what you get and the fewest you accept. */
function curveEstimate(curve: Curve | null, direction: CurveDirection, atoms: bigint | null, slippageBps: bigint | null): CurveEstimate | null {
  if (curve === null || atoms === null || slippageBps === null || curve.launch.lifecycle !== "Live") return null;
  try {
    const out = direction === "buy" ? previewBuy(curve.launch, atoms).memeOutNet : previewSell(curve.launch, atoms, curve.launch.sellBurnBps).quoteOutNet;
    const decimals = direction === "buy" ? curve.decimals : curve.quote.decimals;
    const min = minimumOut(out, slippageBps);
    return { out, min, outText: amtExact({ n: out, scale: decimals }) };
  } catch {
    return null;
  }
}
