"use client";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag } from "@mysten/sui/utils";
import { use, useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { ToastRoute, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { useLaunchpadChain } from "#web/components/launchpad/trade/CoinTrade.tsx";
import { CoinTradeSignerProvider } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeProvider, useCurveTrade } from "#web/components/launchpad/trade/CurveTradeProvider.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";

import { useTradeKit } from "../../feed-ui/shell-bridge";
import type { TradeSettlement } from "../../trade/trade-kit";
import { isOffered } from "../../trades/trade-quote-view";
import { curveStep, homeSlippage, NOT_SENT, shortMessage } from "../quick-buy-model";

/** The words when a sale stops for a reason the trade path did not name. */
export const NOT_SOLD = "Couldn’t sell. Nothing was sent.";

/** One preset press: the coin, how it trades, and exactly what it sells. */
export type SellJob = Readonly<{
  id: number;
  key: string;
  href: string;
  coin: Readonly<{ coin_type: string; symbol: string; decimals: number; icon_url: string | null }>;
  /** Through the coin's live curve, or the swap into SUI. */
  route: Readonly<{ kind: "curve"; launchId: string }> | Readonly<{ kind: "swap" }>;
  /** The coin sold, in atoms, and as the curve form takes it ("250.5"). */
  atoms: bigint;
  amount: string;
  slippageBps: number;
  /** The balance read the sale was cut from (`Spent`). */
  from: string;
}>;

/**
 * How a sale ended. `ok`: filled (or sent), `toasted` when the trade path already said so.
 * `fallback`: a sale needs another route or fee approval.
 */
export type SellOutcome =
  | Readonly<{ kind: "ok"; sent: boolean; toasted: boolean; recheck?: () => Promise<TradeSettlement> }>
  | Readonly<{ kind: "failed"; message: string }>
  | Readonly<{ kind: "confirmed" }>
  | Readonly<{ kind: "reverted"; message: string }>
  /** The trader said no in the wallet: nothing was sent, and the toast stays neutral. */
  | Readonly<{ kind: "cancelled"; message: string }>
  | Readonly<{ kind: "fallback" }>;

type JobProps = Readonly<{ job: SellJob; onSettled: (job: SellJob, outcome: SellOutcome) => void; onDone: (job: SellJob) => void }>;

/** After a curve sale lands, its session stays this long at most for the fill's event. */
const SETTLE_MS = 15_000;

/**
 * Runs the portfolio sheet's sales on the shared trade paths, as the one-tap buy runs its buys: a
 * coin on its curve through the coin page's curve controller (signed in the wallet, no in-app
 * review), a graduated coin through the shell's swap into SUI. Loaded on the first Sell.
 */
export function SellRunner({ jobs, onSettled, onDone }: Readonly<{ jobs: readonly SellJob[] }> & Omit<JobProps, "job">) {
  const setup = use(CurveTradeSetupContext);
  const config = setup?.availability.status === "available" ? setup.availability.config : null;
  return jobs.map((job) => {
    if (job.route.kind === "swap") return <SwapJob job={job} key={job.id} onDone={onDone} onSettled={onSettled} />;
    if (!config || !setup) return <Fallback job={job} key={job.id} onDone={onDone} onSettled={onSettled} />;
    return <CurveJob config={config} connection={setup.connection} job={job} key={job.id} launchId={job.route.launchId} onDone={onDone} onSettled={onSettled} />;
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

async function swap(kit: ReturnType<typeof useTradeKit>, job: SellJob): Promise<SellOutcome> {
  if (!kit || !kit.signedIn || job.atoms <= 0n) return { kind: "fallback" };
  try {
    const answer = await kit.quote({ in_coin: job.coin.coin_type, out_coin: SUI_COIN_TYPE, side: "sell", amount_in: job.atoms.toString(), slippage_bps: homeSlippage(job.slippageBps) });
    if (answer.status !== "ok" || !isOffered(answer.quote, Date.now()) || answer.quote.offer_refused) {
      return { kind: "failed", message: answer.status === "ok" && answer.quote.offer_refused === "insufficient_balance" ? `Not enough ${job.coin.symbol}. Nothing was sent.` : NOT_SOLD };
    }
    const result = await kit.send({
      quote: answer.quote,
      trackPending: true,
      coins: { in: { symbol: job.coin.symbol, decimals: job.coin.decimals, iconUrl: job.coin.icon_url }, out: { symbol: "SUI", decimals: 9 } },
    });
    if (result.status === "fee_required") return { kind: "fallback" };
    if (result.status === "refused") return { kind: result.code === "rejected" ? "cancelled" : "failed", message: shortMessage(result.message) };
    // The swap path toasts the fill itself.
    return result.status === "pending"
      ? { kind: "ok", sent: true, toasted: true, ...(result.recheck ? { recheck: result.recheck } : {}) }
      : { kind: "ok", sent: false, toasted: true };
  } catch {
    return { kind: "failed", message: "Couldn’t check the sale. See your activity before trying again." };
  }
}

/** The curve session's own toasts go nowhere: the sheet says the outcome once, in the kit toast. */
const QUIET: ShowToast = () => undefined;

function CurveJob({ job, launchId, config, connection, onSettled, onDone }: JobProps & Readonly<{ launchId: string; config: SigningChainConfig; connection: Readonly<{ privyAppId: string | null; nonce: string }> }>) {
  const chain = useLaunchpadChain(config);
  return (
    <CoinTradeSignerProvider network={config.network} nonce={connection.nonce} privyAppId={connection.privyAppId}>
      <ToastRoute show={QUIET}>
        <CurveTradeProvider chain={chain} coinIconUrl={job.coin.icon_url} launchId={launchId} onInvalidate={keepLive}>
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
  const { sell } = session.controllers;
  const state = useSyncExternalStore(sell.subscribe, sell.getState, sell.getState);
  const started = useRef(false);
  const settled = useRef(false);
  const chosen = useRef(false);

  // Once the curve is read (and is this coin's), Sell starts at the preset's amount, signed in the wallet.
  useEffect(() => {
    if (started.current || settled.current || session.curve.status === "reading") return;
    const fail = (message: string) => {
      settled.current = true;
      onSettled(job, { kind: "failed", message });
      onDone(job);
    };
    if (session.curve.status !== "ok") return fail(shortMessage(session.curve.message));
    if (!sameCoinType(session.curve.curve.launch.memeType, job.coin.coin_type)) return fail(NOT_SOLD);
    started.current = true;
    sell.edit({ ...sell.getState().input, direction: "sell", amount: job.amount, slippageBps: BigInt(homeSlippage(job.slippageBps)) });
    sell.submit({ confirmInWallet: true });
  }, [session.curve, sell, job, onSettled, onDone]);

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
      onDone(job);
      return;
    }
    const timer = window.setTimeout(() => onDone(job), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [landed, read, job, onDone]);
  return null;
}

function curveSaleOutcome(client: ClientWithCoreApi, step: Readonly<{ sent: boolean; digest: string }>): SellOutcome {
  return step.sent
    ? { kind: "ok", sent: true, toasted: false, recheck: () => readCurveSettlement(client, step.digest) }
    : { kind: "ok", sent: false, toasted: false };
}

async function readCurveSettlement(client: ClientWithCoreApi, digest: string): Promise<TradeSettlement> {
  const result = await client.core.getTransaction({ digest, include: { effects: true } });
  const transaction = result.Transaction ?? result.FailedTransaction;
  if (!transaction?.effects || transaction.checkpoint == null || transaction.effects.transactionDigest !== digest) return "pending";
  return transaction.effects.status.success ? "confirmed" : "failed";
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
