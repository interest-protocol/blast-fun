"use client";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { atomsText } from "@blast/core/web/format.ts";
import { use, useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { useTradeKit } from "../feed-ui/shell-bridge";
import type { CurveTradeInput } from "#web/components/launchpad/trade/curve-adapter.ts";
import { quickCurvePayment } from "./quick-swap";
import { quickBaseRoute, quickCurveExactOut, readQuickWallet, reviewAction } from "./quick-pay-route";
import type { TradeAction } from "../coins/swap-model";
import { amountWithSymbol, sameCoinType } from "../coins/pay-route";

import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { ToastRoute, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { useLaunchpadChain } from "#web/components/launchpad/trade/use-launchpad-chain.ts";
import { CoinTradeSignerProvider, useCoinTradeWallet } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeProvider, useCurveTrade } from "#web/components/launchpad/trade/CurveTradeProvider.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { TradeShow } from "#web/components/blast-feel/trade-show.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import type { TradeSettlement } from "../trade/trade-kit";
import { readTradeSettlement } from "../trade/trade-settlement";
import { inTurn } from "../trade/trade-turns.ts";
import type { RowBuy } from "./phone-home-model";
import { curveKept, curveStep, homeSlippage, NOT_SENT, shortMessage } from "./quick-buy-model";
import { correctPaid } from "./trade-receipt-toast.tsx";

/** One ⚡ tap: the row's coin and what it buys. */
export type QuickBuyJob = Readonly<{
  id: number; key: string; buy: RowBuy; walletAddress: string; isCurrentViewer: () => boolean; href?: string; show: TradeShow;
  /** The press's toast (`showTradeStarted`). */
  toast: string;
}>;

/**
 * How a tap ended. `ok`: filled or sent. `fallback`: one tap cannot finish it
 * (a fee to accept, a sale to join).
 */
export type QuickBuyOutcome =
  /** `paid`: what the buy spent when it was not the Quick Buy amount ("12.4 USDC → 5 SUI"). */
  | Readonly<{ kind: "ok"; sent: boolean; digest: string | null; paid?: string; recheck?: () => Promise<TradeSettlement> }>
  /** Only a coin a tap cannot route on its own could pay: the trade sheet opens on it. Nothing was sent. */
  | Readonly<{ kind: "review"; message: string; action: TradeAction }>
  | Readonly<{ kind: "failed"; message: string; unsure?: true }>
  /** The trader said no in the wallet: nothing was sent, and the toast stays neutral. */
  | Readonly<{ kind: "cancelled"; message: string }>
  | Readonly<{ kind: "fallback" }>;

type JobProps = Readonly<{ job: QuickBuyJob; onSettled: (job: QuickBuyJob, outcome: QuickBuyOutcome) => void; onDone: (job: QuickBuyJob) => void }>;

/** After a curve buy lands, its session stays this long at most for the fill's event (sound, verified report). */
const SETTLE_MS = 15_000;

/**
 * Runs Home's one-tap buys on the shared trade paths, with no screen of its own: a coin on its curve
 * through the coin page's curve controller, signed in the wallet without an in-app review.
 */
export function QuickBuyRunner({ jobs, onSettled, onDone }: Readonly<{ jobs: readonly QuickBuyJob[] }> & Omit<JobProps, "job">) {
  const setup = use(CurveTradeSetupContext);
  const config = setup?.availability.status === "available" ? setup.availability.config : null;
  return jobs.map((job) => {
    if (job.buy.route !== "curve" || !config || !setup) return <Fallback job={job} key={job.id} onDone={onDone} onSettled={onSettled} />;
    return <CurveJob config={config} connection={setup.connection} job={job} key={job.id} onDone={onDone} onSettled={onSettled} />;
  });
}

/** A sale to join, or curve trading off here: the trade sheet does it. */
function Fallback({ job, onSettled, onDone }: JobProps) {
  useEffect(() => {
    onSettled(job, { kind: "fallback" });
    onDone(job);
  }, [job, onSettled, onDone]);
  return null;
}

/** The curve session's own toasts go nowhere: the tap says the outcome once, in the kit toast. */
const QUIET: ShowToast = () => undefined;

function CurveJob({ job, config, connection, onSettled, onDone }: JobProps & Readonly<{ config: SigningChainConfig; connection: Readonly<{ privyAppId: string | null; nonce: string }> }>) {
  const chain = useLaunchpadChain(config);
  const launchId = job.buy.action.coin.launch_id;
  const quote = job.buy.curveQuoteType;
  // A short ⚡ reads the curve first: it may route, and a route is priced against the live curve.
  const direct = !job.buy.pill.routes && !!quote && sameCoinType(quote, SOCIAL_TRADE_BASE_COINS[job.buy.pay]);
  useEffect(() => {
    if (!launchId) {
      onSettled(job, { kind: "fallback" });
      onDone(job);
    }
  }, [launchId, job, onSettled, onDone]);
  if (!launchId) return null;
  return (
    <CoinTradeSignerProvider network={config.network} nonce={connection.nonce} privyAppId={connection.privyAppId}>
      <ToastRoute show={QUIET}>
        <CurveTradeProvider preflightOnly={direct} displayBalances={false} chain={chain} canSubmit={job.isCurrentViewer} expectedWalletAddress={job.walletAddress} coinIconUrl={job.buy.action.coin.icon_url} launchId={launchId} onInvalidate={keepHomeLive}>
          <CurveRun client={chain.client} direct={direct} job={job} onDone={onDone} onSettled={onSettled} />
        </CurveTradeProvider>
      </ToastRoute>
    </CoinTradeSignerProvider>
  );
}

/** Home's rows follow the market feed on their own; the session refreshes its own reads. */
function keepHomeLive() {}

function CurveRun({ client, direct, job, onSettled, onDone }: JobProps & Readonly<{ client: ClientWithCoreApi; direct: boolean }>) {
  const session = useCurveTrade();
  const signers = useLaunchpadSigners();
  const kit = useTradeKit();
  const walletPending = useCoinTradeWallet()?.pending ?? false;
  const { buy } = session.controllers;
  const state = useSyncExternalStore(buy.subscribe, buy.getState, buy.getState);
  const started = useRef(false);
  const preparing = useRef(false);
  const settled = useRef(false);
  const chosen = useRef(false);
  /** What a routed tap spent, for the receipt; undefined when it paid the Quick Buy amount. */
  const paid = useRef<string | undefined>(undefined);
  /** False once this tap's session unmounts: a route still being priced must not submit or report then. */
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // Once the curve and the trade wallet are read (and the curve is this coin's), Buy starts at the
  // tap's amount, signed in the wallet. Submitting before the wallet loads finds no signer.
  useEffect(() => {
    if (preparing.current || settled.current || (!direct && session.curve.status === "reading") || walletPending) return;
    const stop = (outcome: Extract<QuickBuyOutcome, { kind: "failed" | "review" }>) => {
      if (!live.current || settled.current) return;
      settled.current = true;
      onSettled(job, outcome);
      onDone(job);
    };
    const fail = (message: string) => stop({ kind: "failed", message });
    if (!isCurrentWallet()) return fail(NOT_SENT);
    preparing.current = true;
    const submit = (balanceTypes: NonNullable<CurveTradeInput["balanceTypes"]>, routed?: Pick<CurveTradeInput, "payment" | "minimumOut">, spend?: Readonly<{ amount: string; paid: string }>) => {
      if (!live.current || settled.current) return;
      if (!isCurrentWallet()) return fail(NOT_SENT);
      paid.current = spend?.paid;
      buy.edit({ ...buy.getState().input, direction: "buy", amount: spend?.amount ?? job.buy.amount,
        balanceTypes, quickBuy: true,
        slippageBps: BigInt(homeSlippage(job.buy.action.slippageBps)), ...routed });
      started.current = true;
      buy.submit({ confirmInWallet: true });
    };
    const pay = SOCIAL_TRADE_BASE_COINS[job.buy.pay];
    // These are expectations only. The adapter verifies both types and computes
    // price and slippage from a fresh on-chain launch before any signature.
    if (direct) return submit({ quoteType: pay, memeType: job.buy.action.coin.coin_type });
    if (session.curve.status !== "ok") return fail(session.curve.status === "reading" ? NOT_SENT : shortMessage(session.curve.message));
    const { launch, quote: quoteCoin } = session.curve.curve;
    if (!sameCoinType(launch.memeType, job.buy.action.coin.coin_type)) return fail(NOT_SENT);
    const types = { quoteType: launch.quoteType, memeType: launch.memeType };
    const failed = (error: unknown) => fail(error instanceof Error ? shortMessage(error.message) : NOT_SENT);
    // A route's price lives 20 s, so it is asked for only once the wallet's earlier buys with this coin are over.
    const earlierBuysOver = () => inTurn(job.walletAddress, [pay], async () => undefined);
    if (job.buy.pill.routes) {
      if (!kit) return fail(NOT_SENT);
      void earlierBuysOver().then(() => routeCurve(kit, launch, types)).catch(failed);
      return;
    }
    if (sameCoinType(launch.quoteType, pay)) submit(types);
    else void earlierBuysOver().then(() => quickCurvePayment(kit, job.buy, launch)).then((payment) => submit(types, payment), failed);
    /** The Quick Buy coin was short when the pill was drawn: read the wallet now and pay from the coin the rules pick. */
    async function routeCurve(tradeKit: NonNullable<typeof kit>, curve: typeof launch, balanceTypes: typeof types) {
      const wallet = await readQuickWallet(tradeKit, job.buy);
      if ("failed" in wallet) return fail(wallet.failed);
      const quickCovers = wallet.quick !== null && wallet.quick.atoms >= wallet.want;
      if (quickCovers) {
        if (sameCoinType(curve.quoteType, pay)) return submit(balanceTypes);
        return submit(balanceTypes, await quickCurvePayment(tradeKit, job.buy, curve));
      }
      if (sameCoinType(curve.quoteType, pay)) {
        const routed = await quickCurveExactOut(tradeKit, job.buy, wallet, curve);
        if ("failed" in routed) return fail(routed.failed);
        const { amount, paid: spent, ...payment } = routed.ok;
        return submit(balanceTypes, payment, { amount, paid: spent });
      }
      const plan = await quickBaseRoute(tradeKit, job.buy, wallet, (coin, atoms) => reviewAction(job.buy, coin, atoms));
      if (plan.kind === "failed") return fail(plan.message);
      if (plan.kind === "review") return stop(plan);
      if (plan.kind === "direct") return submit(balanceTypes, await quickCurvePayment(tradeKit, job.buy, curve));
      const spend = { amount: atomsText(plan.atoms, plan.coin.decimals), paid: amountWithSymbol(plan.atoms, plan.coin.decimals, plan.coin.symbol) };
      // The other base coin is the curve's own quote coin: it pays the curve directly.
      if (sameCoinType(curve.quoteType, plan.coin.coinType)) return submit(balanceTypes, undefined, spend);
      const payment = await quickCurvePayment(tradeKit, job.buy, curve, { coinType: plan.coin.coinType, symbol: plan.coin.symbol, decimals: plan.coin.decimals, atoms: plan.atoms });
      return submit(balanceTypes, payment, { ...spend, paid: `${spend.paid} → ${amountWithSymbol(BigInt(payment.payment!.quoteAmount), quoteCoin.decimals, quoteCoin.symbol)}` });
    }
    function isCurrentWallet() {
      const address = signers.current()?.address;
      return address && normalizeSuiAddress(address) === normalizeSuiAddress(job.walletAddress) && job.isCurrentViewer();
    }
  }, [direct, session.curve, walletPending, kit, buy, signers, job, onSettled, onDone]);

  // The outcome is reported once, from the trade's own transitions: its store's subscription calls this the moment
  // the trade moves (a microtask later, so it never re-enters the store mid-notification), not an effect a render
  // later. An effect event reads the newest signers and callbacks without re-subscribing.
  const settle = useEffectEvent((current: ActionState<unknown>) => {
    if (!started.current || settled.current) return;
    const step = curveStep(current);
    if (step.kind === "wait") return;
    const kind = signers.kinds[0];
    if (step.kind === "choose" && !chosen.current && kind) {
      chosen.current = true;
      buy.chooseSigner(kind);
      return;
    }
    settled.current = true;
    if (step.kind === "done") {
      // The session stays mounted until the fill's event is read (its sound and verified report).
      onSettled(job, {
        kind: "ok", sent: step.sent, digest: step.digest,
        ...(paid.current ? { paid: paid.current } : {}),
        ...(step.sent ? { recheck: () => readTradeSettlement(client, step.digest) } : {}),
      });
      return;
    }
    if (step.kind === "cancelled") {
      onSettled(job, { kind: "cancelled", message: step.message });
      onDone(job);
      return;
    }
    if (step.kind === "choose" || step.review) buy.cancel();
    onSettled(job, { kind: "failed", message: step.kind === "choose" ? NOT_SENT : step.message });
    onDone(job);
  });
  useEffect(() => {
    let live = true;
    const check = () => queueMicrotask(() => { if (live) settle(buy.getState()); });
    check();
    const stop = buy.subscribe(check);
    return () => {
      live = false;
      stop();
    };
  }, [buy]);

  // Only this tap's submit reaches these phases: the session is the tap's own.
  const landed = state.phase === "succeeded" || state.phase === "ambiguous" ? state.digest : null;
  const read = landed === null ? undefined : session.completed[landed];
  useEffect(() => {
    if (landed === null) return;
    if (read !== undefined) {
      const kept = curveKept(read, session.curve.status === "ok" ? session.curve.curve.quote : undefined);
      if (kept) {
        job.show("confirmed", undefined, kept);
        correctPaid(job, landed, kept);
      }
      onDone(job);
      return;
    }
    const timer = window.setTimeout(() => onDone(job), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [landed, read, session.curve, job, onDone]);
  return null;
}
