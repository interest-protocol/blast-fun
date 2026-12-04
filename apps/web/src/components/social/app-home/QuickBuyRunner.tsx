"use client";

import { normalizeStructTag } from "@mysten/sui/utils";
import { use, useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { ToastRoute, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { useLaunchpadChain } from "#web/components/launchpad/trade/CoinTrade.tsx";
import { CoinTradeSignerProvider, useCoinTradeWallet } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeProvider, useCurveTrade } from "#web/components/launchpad/trade/CurveTradeProvider.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";

import { useTradeKit } from "../feed-ui/shell-bridge";
import { isOffered } from "../trades/trade-quote-view";
import type { RowBuy } from "./phone-home-model";
import { curveStep, homeSlippage, NOT_SENT, shortMessage, swapQuoteRequest } from "./quick-buy-model";

/** One ⚡ tap: the row's coin and what it buys. */
export type QuickBuyJob = Readonly<{ id: number; key: string; href: string; symbol: string; buy: RowBuy }>;

/**
 * How a tap ended. `ok`: filled (or sent), and `toasted` when the trade path already said so in its
 * own toast. `fallback`: one tap cannot finish it (a fee to accept, a sale to join): open the trade.
 */
export type QuickBuyOutcome =
  | Readonly<{ kind: "ok"; sent: boolean; toasted: boolean }>
  | Readonly<{ kind: "failed"; message: string }>
  /** The trader said no in the wallet: nothing was sent, and the toast stays neutral. */
  | Readonly<{ kind: "cancelled"; message: string }>
  | Readonly<{ kind: "fallback" }>;

type JobProps = Readonly<{ job: QuickBuyJob; onSettled: (job: QuickBuyJob, outcome: QuickBuyOutcome) => void; onDone: (job: QuickBuyJob) => void }>;

/** After a curve buy lands, its session stays this long at most for the fill's event (sound, verified report). */
const SETTLE_MS = 15_000;

/**
 * Runs Home's one-tap buys on the shared trade paths, with no screen of its own: a coin on its curve
 * through the coin page's curve controller (signed in the wallet without an in-app review), a
 * graduated coin through the shell's swap (`useTradeKit`). Loaded on the first tap.
 */
export function QuickBuyRunner({ jobs, onSettled, onDone }: Readonly<{ jobs: readonly QuickBuyJob[] }> & Omit<JobProps, "job">) {
  const setup = use(CurveTradeSetupContext);
  const config = setup?.availability.status === "available" ? setup.availability.config : null;
  return jobs.map((job) => {
    if (job.buy.route === "swap") return <SwapJob job={job} key={job.id} onDone={onDone} onSettled={onSettled} />;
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

function SwapJob({ job, onSettled, onDone }: JobProps) {
  const kit = useTradeKit();
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    void swap(kit, job).then((outcome) => {
      onSettled(job, outcome);
      onDone(job);
    });
  }, [kit, job, onSettled, onDone]);
  return null;
}

async function swap(kit: ReturnType<typeof useTradeKit>, job: QuickBuyJob): Promise<QuickBuyOutcome> {
  const request = swapQuoteRequest(job.buy);
  if (!kit || !kit.signedIn || !request) return { kind: "fallback" };
  try {
    const answer = await kit.quote(request);
    if (answer.status !== "ok" || !isOffered(answer.quote, Date.now()) || answer.quote.offer_refused) {
      return { kind: "failed", message: answer.status === "ok" && answer.quote.offer_refused === "insufficient_balance" ? `Not enough ${job.buy.pill.coin}. Nothing was sent.` : NOT_SENT };
    }
    const { coin } = job.buy.action;
    const result = await kit.send({
      quote: answer.quote,
      coins: { in: { symbol: job.buy.pill.coin, decimals: job.buy.pay === "sui" ? 9 : 6 }, out: { symbol: coin.symbol, decimals: coin.decimals, iconUrl: coin.icon_url } },
    });
    if (result.status === "fee_required") return { kind: "fallback" };
    if (result.status === "refused") return { kind: result.code === "rejected" ? "cancelled" : "failed", message: shortMessage(result.message) };
    // The swap path toasts the fill itself.
    return { kind: "ok", sent: result.status === "pending", toasted: true };
  } catch {
    return { kind: "failed", message: "Couldn’t check the buy. See your activity before trying again." };
  }
}

/** The curve session's own toasts go nowhere: the tap says the outcome once, in the kit toast. */
const QUIET: ShowToast = () => undefined;

function CurveJob({ job, config, connection, onSettled, onDone }: JobProps & Readonly<{ config: SigningChainConfig; connection: Readonly<{ privyAppId: string | null; nonce: string }> }>) {
  const chain = useLaunchpadChain(config);
  const launchId = job.buy.action.coin.launch_id;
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
        <CurveTradeProvider chain={chain} coinIconUrl={job.buy.action.coin.icon_url} launchId={launchId} onInvalidate={keepHomeLive}>
          <CurveRun job={job} onDone={onDone} onSettled={onSettled} />
        </CurveTradeProvider>
      </ToastRoute>
    </CoinTradeSignerProvider>
  );
}

/** Home's rows follow the market feed on their own; the session refreshes its own reads. */
function keepHomeLive() {}

function CurveRun({ job, onSettled, onDone }: JobProps) {
  const session = useCurveTrade();
  const signers = useLaunchpadSigners();
  const walletPending = useCoinTradeWallet()?.pending ?? false;
  const { buy } = session.controllers;
  const state = useSyncExternalStore(buy.subscribe, buy.getState, buy.getState);
  const started = useRef(false);
  const settled = useRef(false);
  const chosen = useRef(false);

  // Once the curve and the trade wallet are read (and the curve is this coin's), Buy starts at the
  // tap's amount, signed in the wallet. Submitting before the wallet loads finds no signer.
  useEffect(() => {
    if (started.current || settled.current || session.curve.status === "reading" || walletPending) return;
    const fail = (message: string) => {
      settled.current = true;
      onSettled(job, { kind: "failed", message });
      onDone(job);
    };
    if (session.curve.status !== "ok") return fail(shortMessage(session.curve.message));
    if (!sameCoinType(session.curve.curve.launch.memeType, job.buy.action.coin.coin_type)) return fail(NOT_SENT);
    started.current = true;
    buy.edit({ ...buy.getState().input, direction: "buy", amount: job.buy.amount, slippageBps: BigInt(homeSlippage(job.buy.action.slippageBps)) });
    buy.submit({ confirmInWallet: true });
  }, [session.curve, walletPending, buy, job, onSettled, onDone]);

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
      onSettled(job, { kind: "ok", sent: step.sent, toasted: false });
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
      onDone(job);
      return;
    }
    const timer = window.setTimeout(() => onDone(job), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [landed, read, job, onDone]);
  return null;
}

function sameCoinType(a: string, b: string): boolean {
  try {
    return normalizeStructTag(a) === normalizeStructTag(b);
  } catch {
    return false;
  }
}
