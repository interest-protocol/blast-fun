"use client";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { use, useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { ToastRoute, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { useLaunchpadChain } from "#web/components/launchpad/trade/use-launchpad-chain.ts";
import { CoinTradeSignerProvider, useCoinTradeWallet } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeProvider, useCurveTrade } from "#web/components/launchpad/trade/CurveTradeProvider.tsx";
import type { CompletedTrade } from "#web/components/launchpad/trade/completed-trade.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { TradeShow } from "#web/components/blast-feel/trade-show.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";

import type { TradeSettlement } from "../../trade/trade-kit";
import { readTradeSettlement } from "../../trade/trade-settlement";
import { curveStep, homeSlippage, NOT_SENT, shortMessage } from "../quick-buy-model";
import { NOT_SOLD, receivedText } from "../quick-swap";
import type { QuickPay } from "../app-home-model";

/** One preset press: the coin, how it trades, and exactly what it sells. */
export type SellJob = Readonly<{
  id: number;
  key: string;
  owner: string;
  walletAddress: string;
  isCurrentViewer: () => boolean;
  coin: Readonly<{ coin_type: string; symbol: string; decimals: number; icon_url: string | null }>;
  launchId?: string;
  /** The coin sold, in atoms, and as the curve form takes it ("250.5"). */
  atoms: bigint;
  payout: QuickPay;
  amount: string;
  slippageBps: number;
  /** The balance read the sale was cut from (`Spent`). */
  from: string;
  readAt?: number;
  show: TradeShow;
  /** The press's toast (`showTradeStarted`). */
  toast: string;
}>;

/**
 * How a sale ended. `ok`: filled or sent. `fallback`: a sale needs another route or fee approval.
 */
export type SellOutcome =
  | Readonly<{ kind: "ok"; sent: boolean; digest: string | null; received?: string; recheck?: () => Promise<TradeSettlement> }>
  | Readonly<{ kind: "failed"; message: string; unsure?: true }>
  /** The trader said no in the wallet: nothing was sent, and the toast stays neutral. */
  | Readonly<{ kind: "cancelled"; message: string }>
  | Readonly<{ kind: "fallback" }>;

type JobProps = Readonly<{ job: SellJob; onSettled: (job: SellJob, outcome: SellOutcome) => void; onDone: (job: SellJob) => void }>;

/** After a curve sale lands, its session stays this long at most for the fill's event. */
const SETTLE_MS = 15_000;

/**
 * Runs the portfolio sheet’s curve sales through the coin page’s curve controller.
 */
export function SellRunner({ jobs, onSettled, onDone }: Readonly<{ jobs: readonly SellJob[] }> & Omit<JobProps, "job">) {
  const setup = use(CurveTradeSetupContext);
  const config = setup?.availability.status === "available" ? setup.availability.config : null;
  return jobs.map((job) => {
    if (!job.launchId || !config || !setup) return <Fallback job={job} key={job.id} onDone={onDone} onSettled={onSettled} />;
    return <CurveJob config={config} connection={setup.connection} job={job} key={job.id} launchId={job.launchId} onDone={onDone} onSettled={onSettled} />;
  });
}

/** Curve trading is off here: the trade sheet sells it. */
function Fallback({ job, onSettled, onDone }: JobProps) {
  useEffect(() => {
    onSettled(job, { kind: "fallback" });
    onDone(job);
  }, [job, onSettled, onDone]);
  return null;
}

/** The curve session's own toasts go nowhere: the sheet says the outcome once, in the kit toast. */
const QUIET: ShowToast = () => undefined;

function CurveJob({ job, launchId, config, connection, onSettled, onDone }: JobProps & Readonly<{ launchId: string; config: SigningChainConfig; connection: Readonly<{ privyAppId: string | null; nonce: string }> }>) {
  const chain = useLaunchpadChain(config);
  return (
    <CoinTradeSignerProvider network={config.network} nonce={connection.nonce} privyAppId={connection.privyAppId}>
      <ToastRoute show={QUIET}>
        <CurveTradeProvider displayBalances={false} chain={chain} canSubmit={job.isCurrentViewer} expectedWalletAddress={job.walletAddress} coinIconUrl={job.coin.icon_url} launchId={launchId} onInvalidate={keepLive}>
          <CurveRun client={chain.client} job={job} onDone={onDone} onSettled={onSettled} />
        </CurveTradeProvider>
      </ToastRoute>
    </CoinTradeSignerProvider>
  );
}

/** The shell's portfolio read refreshes after the sale; the session refreshes its own reads. */
function keepLive() {}

function CurveRun({ client, job, onSettled, onDone }: JobProps & Readonly<{ client: ClientWithCoreApi }>) {
  const session = useCurveTrade();
  const signers = useLaunchpadSigners();
  const walletPending = useCoinTradeWallet()?.pending ?? false;
  const { sell } = session.controllers;
  const state = useSyncExternalStore(sell.subscribe, sell.getState, sell.getState);
  const started = useRef(false);
  const settled = useRef(false);
  const chosen = useRef(false);

  // Once the curve is read (and is this coin's), Sell starts at the preset's amount, signed in the wallet.
  useEffect(() => {
    if (started.current || settled.current || walletPending) return;
    const fail = (message: string) => {
      settled.current = true;
      onSettled(job, { kind: "failed", message });
      onDone(job);
    };
    const address = signers.current()?.address;
    if (!address || normalizeSuiAddress(address) !== normalizeSuiAddress(job.walletAddress) || !job.isCurrentViewer()) return fail(NOT_SOLD);
    if (session.curve.status === "reading") return;
    if (session.curve.status !== "ok") return fail(shortMessage(session.curve.message));
    if (!sameCoinType(session.curve.curve.launch.memeType, job.coin.coin_type)) return fail(NOT_SOLD);
    started.current = true;
    const { quoteType, memeType } = session.curve.curve.launch;
    sell.edit({ ...sell.getState().input, balanceTypes: { quoteType, memeType }, direction: "sell", payout: job.payout, amount: job.amount, slippageBps: BigInt(homeSlippage(job.slippageBps)) });
    sell.submit({ confirmInWallet: true });
  }, [session.curve, sell, signers, walletPending, job, onSettled, onDone]);

  // The outcome is reported once, from the trade's own transitions: its store's subscription calls this the moment
  // the trade moves (a microtask later, so it never re-enters the store mid-notification), not an effect a render
  // later. An effect event reads the newest signers and callbacks without re-subscribing.
  const settle = useEffectEvent((current: ActionState<unknown>) => {
    if (!started.current || settled.current) return;
    const step = curveStep(current);
    if (step.kind === "wait") return;
    const kind = signers.kinds[0];
    if (step.kind === "choose" && !chosen.current && kind && job.isCurrentViewer()) {
      chosen.current = true;
      sell.chooseSigner(kind);
      return;
    }
    settled.current = true;
    switch (step.kind) {
      case "done":
        onSettled(job, curveSaleOutcome(client, step));
        if (step.sent) onDone(job);
        return;
      case "cancelled":
        onSettled(job, { kind: "cancelled", message: step.message });
        break;
      case "choose":
        sell.cancel();
        onSettled(job, { kind: "failed", message: NOT_SOLD });
        break;
      case "failed":
        if (step.review) sell.cancel();
        onSettled(job, { kind: "failed", message: soldWords(step.message) });
        break;
    }
    onDone(job);
  });
  useEffect(() => {
    let live = true;
    const check = () => queueMicrotask(() => { if (live) settle(sell.getState()); });
    check();
    const stop = sell.subscribe(check);
    return () => {
      live = false;
      stop();
    };
  }, [sell]);

  // A confirmed transaction's fill can arrive after its status.
  const landed = state.phase === "succeeded" ? state.digest : null;
  const read = landed === null ? undefined : session.completed[landed];
  useEffect(() => {
    if (landed === null) return;
    if (read !== undefined) {
      const received = curveProceeds(read, session.curve, job.payout);
      if (received) job.show("confirmed", undefined, received);
      onDone(job);
      return;
    }
    const timer = window.setTimeout(() => onDone(job), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [landed, read, session.curve, job, onDone]);
  return null;
}

/** What the sale brought in, by its own event. Undefined when the curve pays in another coin than the trader gets. */
function curveProceeds(read: CompletedTrade | "unavailable", curve: ReturnType<typeof useCurveTrade>["curve"], payout: QuickPay): string | undefined {
  if (read === "unavailable" || read.kind !== "Sold" || curve.status !== "ok") return undefined;
  const { quote } = curve.curve;
  return quote.symbol.toLowerCase() === payout ? receivedText(read.quoteOutNet.toString(), quote) : undefined;
}

function curveSaleOutcome(client: ClientWithCoreApi, step: Readonly<{ sent: boolean; digest: string }>): SellOutcome {
  return step.sent
    ? { kind: "ok", sent: true, digest: step.digest, recheck: () => readTradeSettlement(client, step.digest) }
    : { kind: "ok", sent: false, digest: step.digest };
}

/** The buy path's own words for "nothing was sent", said as a sale. */
function soldWords(message: string): string {
  return message === NOT_SENT ? NOT_SOLD : message;
}

function sameCoinType(a: string, b: string): boolean {
  try {
    return normalizeStructTag(a) === normalizeStructTag(b);
  } catch {
    return false;
  }
}
