
import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { track } from "@vercel/analytics";
import { commitSignedOutcome, type VerifiedOutcomeReport } from "#web/modules/launchpad-telemetry/client.ts";
import type { OutcomeReport } from "@blast/core/modules/launchpad-telemetry/contracts.ts";
import type { ActionState } from "../transaction/action-machine";
import { boundsOf } from "#web/components/social/trade/sent-trade-check.ts";
import { ANSWER_MS, followTrade, LOST_ANSWER_MS, readTradeSettlement } from "#web/components/social/trade/trade-settlement.ts";
import { SIGNING_MS, STEP_MS } from "#web/components/social/trade/trade-turns.ts";
import { createActionController, type ActionController, type CaptureReceipt, type SignerSource } from "../transaction/controller";

import type { LaunchpadChain } from "../transaction/preflight";
import type { LaunchpadSigner } from "../transaction/signer";
import { DEFAULT_SLIPPAGE_BPS, freshTrade } from "./amount";
import { readCompletedTrade, withRoutedPayment, type CompletedTrade } from "./completed-trade";
import { curveTradeAdapter, type CurveTradeInput, type TradeDirection } from "./curve-adapter";

import { completionDiagnostics, createCurveDiagnosticsReporter, curveDiagnostics, type CurveDiagnostic, type TradeLedger } from "./diagnostics";
import { dropOpenTrade, keepOpenTrade, lateOpenTrade, leaveOpenTrade, openTradeAge, refuseRepeat, type Place } from "./open-trade";
import { commitSignedBuy, reportCompletedBuy, signingPrivySession } from "./outcomes";

/** Curve diagnostics through the site's analytics: closed lists only, never blocking. */
export const reportCurveToAnalytics = createCurveDiagnosticsReporter((name, properties) => track(name, properties));

/**
 * The trade whose submission answer was lost (T-004's ambiguity), if any.
 * While one exists, it can only be reconciled by digest, and no new review
 * opens in either direction.
 */
export function unresolvedTrade<Input = CurveTradeInput>(
  states: Readonly<Record<TradeDirection, ActionState<Input>>>,
): Readonly<{ direction: TradeDirection; digest: string }> | null {
  for (const direction of ["buy", "sell"] as const) {
    const state = states[direction];
    if (state.phase === "ambiguous") return { direction, digest: state.digest };
  }
  return null;
}

/** The controllers whose forms have gone, and what each one has on its way. */
const left = new WeakSet<ActionController<CurveTradeInput>>();
const onItsWay = new WeakMap<ActionController<CurveTradeInput>, string>();

/** The forms of these controllers have gone. A trade of theirs with no known end, also one still being sent, is told by the next form of the coin. */
export function leaveTrades(controllers: Controllers): void {
  for (const controller of [controllers.buy, controllers.sell]) {
    left.add(controller);
    const digest = onItsWay.get(controller);
    if (digest === undefined) continue;
    if (controller.getState().phase === "ambiguous") leaveOpenTrade(digest);
    else lateOpenTrade(digest);
  }
}

/** React runs effects twice while developing: the forms are here after all. */
export function returnToTrades(controllers: Controllers): void {
  left.delete(controllers.buy);
  left.delete(controllers.sell);
}

const LIMITS = { prepareMs: STEP_MS, signMs: SIGNING_MS, sendMs: ANSWER_MS, knownMs: LOST_ANSWER_MS };

export type Controllers = Readonly<Record<TradeDirection, ActionController<CurveTradeInput>>>;

export type Succeeded = Extract<ActionState<CurveTradeInput>, { phase: "succeeded" }>;

/**
 * Both directions' controllers for one launch. The Buy's controller commits
 * each signed digest as this browser's own (`commitOutcome`, by default
 * `commitSignedOutcome`) after the signature and before the submission,
 * without waiting for it; a Sale commits nothing. Both are kept in this browser
 * from the signature until their end is known (`open-trade.ts`).
 */
export function createCurveTradeControllers({
  canSubmit,
  chain,
  signers,
  launchId,
  coinType,
  commitOutcome = commitSignedOutcome,
  captureReceipt,
}: Readonly<{
  canSubmit?: (direction: TradeDirection) => boolean;
  chain: LaunchpadChain;
  signers: SignerSource;
  launchId: string;
  /** The launch's coin, once the curve was read: its pool's forms look for the trade too, if this one completes the curve. */
  coinType?: () => string | undefined;
  commitOutcome?: (outcome: OutcomeReport) => void;
  captureReceipt?: (direction: TradeDirection, signer: LaunchpadSigner, controller: ActionController<CurveTradeInput>) => ReturnType<CaptureReceipt>;
}>): Controllers {
  const create = (direction: TradeDirection) => {
    const commit = direction === "buy" ? commitSignedBuy(commitOutcome) : null;
    let sent: Readonly<{ digest: string; places: readonly Place[] }> | null = null;
    const controller: ActionController<CurveTradeInput> = createActionController({
      canSubmit: () => canSubmit?.(direction) !== false,
      adapter: curveTradeAdapter(direction),
      chain,
      signers,
      input: { launchId, direction, amount: "", slippageBps: DEFAULT_SLIPPAGE_BPS },
      restart: freshTrade,
      limits: LIMITS,
      captureReceipt: (signer) => captureReceipt?.(direction, signer, controller),
      checkOpen: (address, { beside }) => refuseRepeat({ coin: launchId, address }, direction, beside),
      onSigned: (signed) => {
        const { digest, review } = signed;
        const { address } = review.signer;
        const trade = { digest, side: direction, sponsored: review.sponsorReservationId !== undefined, ...boundsOf(review.transactionBytes) };
        const pool = coinType?.();
        sent = { digest, places: [launchId, ...(pool ? [pool] : [])].map((coin) => ({ coin, address })) };
        keepOpenTrade(sent.places[0]!, trade);
        // Only a form of the launch says how it ended.
        for (const place of sent.places.slice(1)) keepOpenTrade(place, { ...trade, tapped: true });
        onItsWay.set(controller, digest);
        if (left.has(controller)) lateOpenTrade(digest);
        commit?.(signed);
      },
    });
    controller.subscribe(() => {
      const { phase } = controller.getState();
      if (sent && phase === "ambiguous") lateOpenTrade(sent.digest);
      if (!sent || (phase !== "succeeded" && phase !== "failed" && phase !== "editing")) return;
      const { digest, places } = sent;
      sent = null;
      onItsWay.delete(controller);
      // Free again with no answer: the trade stays open.
      if (phase === "editing") leaveOpenTrade(digest);
      else for (const place of places) dropOpenTrade(place, digest, phase === "failed" ? "failed" : "confirmed");
    });
    return controller;
  };
  return { buy: create("buy"), sell: create("sell") };
}

/** Who was asked for the open signature. One that comes back after they left is never sent. */
export function signatureOwner() {
  let here = () => true;
  return {
    asked(stillHere: () => boolean) {
      here = stillHere;
    },
    isHere: () => here(),
  };
}

/**
 * Looks for a trade Sui did not show in time, also after its form closed; the controller then says how it ended. Half a
 * minute after it was sent, or once `wanted` says the trader is no longer here, the form is free again: the trade itself stays
 * open in this browser, and `onLeftOpen` goes on looking, whether a form is there or not.
 */
export function followPendingTrade(client: ClientWithCoreApi, controller: ActionController<CurveTradeInput>, { digest, place }: Readonly<{ digest: string; place: Place }>, wanted: () => boolean, onLeftOpen: () => void): void {
  const waiting = () => {
    const now = controller.getState();
    return (now.phase === "ambiguous" || now.phase === "reconciling") && now.digest === digest;
  };
  const free = () => {
    if (!waiting()) stop();
    else if (controller.getState().phase === "ambiguous") {
      controller.acknowledge();
      onLeftOpen();
    }
  };
  let stop = () => {};
  void followTrade(async () => {
    if (await readTradeSettlement(client, digest) !== "pending") controller.recheck();
    return "pending";
  }, () => wanted() && waiting(), LOST_ANSWER_MS - openTradeAge(place, digest)).then(() => {
    // A look that is under way ends first.
    stop = controller.subscribe(free);
    free();
  });
}

/**
 * Follows both directions' states: reports their diagnostics through a guard
 * (a reporter that throws never stops a trade, AC-147); reads the curve and
 * balances again when a review opens or is replaced and when the preflight
 * refuses (a wallet is connected by then); and hands each completion, with its
 * signing latency, to `onCompleted`. Returns the unsubscribe.
 */
export function watchCurveTrades(
  controllers: Controllers,
  {
    deployment,
    report,
    refresh,
    onCompleted,
  }: Readonly<{
    deployment: BlastDeployment;
    report(diagnostic: CurveDiagnostic): void;
    refresh(): void;
    /** `signed`: the input the trade was signed with (a success clears the amount from the controller's own); absent, receipts say only what the curve's event did. */
    onCompleted(direction: TradeDirection, state: Succeeded, latencyMs: number, reportSafely: (diagnostic: CurveDiagnostic) => void, signed?: CurveTradeInput): void;
  }>,
): () => void {
  const reportSafely = (diagnostic: CurveDiagnostic) => {
    try {
      report(diagnostic);
    } catch {
      // Diagnostics are optional.
    }
  };
  const stops = (["buy", "sell"] as const).map((key) => {
    const controller = controllers[key];
    let previous = controller.getState();
    let signingSince: number | null = null;
    return controller.subscribe(() => {
      const next = controller.getState();
      for (const diagnostic of curveDiagnostics(previous, next, key, deployment)) reportSafely(diagnostic);
      if (next.phase === "review" && (previous.phase !== "review" || next.review.id !== previous.review.id)) refresh();
      if (next.phase === "blocked" && previous.phase !== "blocked") refresh();
      if (next.phase === "signing" && previous.phase !== "signing") signingSince = Date.now();
      if (next.phase === "succeeded" && previous.phase !== "succeeded") {
        onCompleted(key, next, signingSince === null ? 0 : Date.now() - signingSince, reportSafely, previous.input);
      }
      previous = next;
    });
  });
  return () => stops.forEach((stop) => stop());
}

export type OnCompleted = Parameters<typeof watchCurveTrades>[1]["onCompleted"];

/**
 * What happens when a trade completes (`watchCurveTrades`' `onCompleted`):
 * the completed event is read from the node and handed to `onRead`; its
 * diagnostics are reported once per digest through `ledger`; and a completed
 * `Bought` that the ledger has not seen in this browser is reported to the
 * verified-outcome route (`reportOutcome`, `reportCompletedBuy`). A Sale, or
 * a transaction without the expected event, reports no outcome.
 */
export function curveCompletionHandler({
  client,
  deployment,
  launchId,
  ledger,
  decimals,
  signer,
  reportOutcome,
  privyTokenTimeoutMs,
  onRead = () => {},
}: Readonly<{
  client: ClientWithCoreApi;
  deployment: BlastDeployment;
  launchId: string;
  ledger: TradeLedger;
  /** Decimals of the amount a trade in `direction` receives; null when unknown. */
  decimals(direction: TradeDirection): number | null;
  /** The signer now connected; a Privy session's token goes with its own completed Buy's report. */
  signer(): LaunchpadSigner | null;
  reportOutcome(outcome: VerifiedOutcomeReport): void;
  /** The longest a report waits for the Privy session's token (`BUY_PRIVY_TOKEN_TIMEOUT_MS`). */
  privyTokenTimeoutMs?: number;
  onRead?(digest: string, read: CompletedTrade | "unavailable"): void;
}>): OnCompleted {
  return (direction, { digest, review }, latencyMs, reportSafely, signed) => {
    void readCompletedTrade(client, deployment, digest).then((read) => {
      const trade = read.status === "ok" ? withRoutedPayment(read.trade, signed) : null;
      onRead(digest, trade ?? "unavailable");
      const diagnostics = completionDiagnostics({
        direction,
        launchId,
        digest,
        facts: review.facts,
        decimals: decimals(direction),
        trade,
        latencyMs,
        ledger,
      });
      for (const diagnostic of diagnostics) reportSafely(diagnostic);
      // The ledger's first sight of this completed `Bought` in this browser: the conversion the server verifies.
      if (diagnostics.some((diagnostic) => diagnostic.event === "curve_conversion")) {
        reportCompletedBuy({
          outcome: { kind: "buy", launchId, txDigest: digest },
          accessToken: signingPrivySession(review.signer, signer()),
          report: reportOutcome,
          ...(privyTokenTimeoutMs === undefined ? {} : { privyTokenTimeoutMs }),
        });
      }
    });
  };
}

/**
 * The session's controllers: while either direction is unresolved
 * (`unresolvedTrade`), `submit`, `chooseSigner` and `approve` do nothing in
 * both directions, so no review opens, advances, or is signed until the lost
 * trade is reconciled by digest (`recheck`), whatever the markup offers.
 */
export function gateWhileUnresolved<Input = CurveTradeInput>(
  controllers: Readonly<Record<TradeDirection, ActionController<Input>>>,
): Readonly<Record<TradeDirection, ActionController<Input>>> {
  const open = () => unresolvedTrade<Input>({ buy: controllers.buy.getState(), sell: controllers.sell.getState() }) === null;
  const gate = (controller: ActionController<Input>): ActionController<Input> => ({
    ...controller,
    submit: (options) => void (open() && controller.submit(options)),
    chooseSigner: (kind) => void (open() && controller.chooseSigner(kind)),
    approve: (reviewId) => void (open() && controller.approve(reviewId)),
  });
  return { buy: gate(controllers.buy), sell: gate(controllers.sell) };
}

/*
 * How long a settled balance is treated as fresh enough not to re-read on return.
 *
 * The same window the shared wallet-balance helper uses for the same job on this rail
 * (`social/coins/use-wallet-coin-balance.ts`), so the two do not disagree about what stale means.
 */
export const BALANCE_STALE_MS = 5_000;

/**
 * Whether returning to the tab should re-read the wallet balances.
 *
 * The rail's "not enough" warning is computed from a balance read once per wallet, so a trader who
 * deposits in another tab comes back to a warning that is wrong and cannot be cleared from the rail.
 * This decides when that number is re-read. It does not make a trade safe -- the press already
 * checks against a fresh read -- it makes the shown number honest.
 *
 * There is no phase guard. This reads the balances alone: it never re-reads the curve, so it cannot
 * move a quote under a trade being signed, and the warning it feeds is editing-only. A guard would
 * only create a case where a skipped read is never retried.
 */
export function shouldRereadBalances(
  input: Readonly<{ visible: boolean; reading: boolean; settledAt: number; now: number }>,
): boolean {
  if (!input.visible) return false;
  /* A read already on its way is as fresh as one started now, and two in flight race each other. */
  if (input.reading) return false;
  return input.now - input.settledAt >= BALANCE_STALE_MS;
}
