"use client";

import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { defineBlastDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";


import { reportVerifiedOutcome, type VerifiedOutcomeReport } from "#web/modules/launchpad-telemetry/client.ts";
import type { OutcomeReport } from "@blast/core/modules/launchpad-telemetry/contracts.ts";

import type { ActionController } from "../transaction/controller";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { hasActiveToast } from "#web/components/blast-ui/toast-actions.ts";
import { useBalancesContext } from "#web/components/social/coins/balances.tsx";
import { useCoinTradeWallet } from "./CoinTradeSignerProvider";
import { usePublishHeldBalance } from "./held-balance.tsx";
import { useLaunchpadSigners } from "../transaction/LaunchpadSignerProvider";
import { useCaptureSignerToast } from "../transaction/use-capture-signer-toast";
import type { LaunchpadChain } from "../transaction/preflight";

import { CurveTradeFill } from "./CurveTradeFill";
import { curveTradeToast, type CompletedTrade } from "./completed-trade";
import { explorerTransactionUrl } from "../transaction/explorer";
import type { CurveTradeInput, TradeDirection } from "./curve-adapter";
import { readCurve, type CurveRead } from "./curve-read";
import { tradeLedger, type CurveDiagnostic, type TradeLedger } from "./diagnostics";

import { reportCurveToAnalytics, createCurveTradeControllers, watchCurveTrades, curveCompletionHandler, gateWhileUnresolved, shouldRefreshOnFocus } from "./curve-trade-provider-model";
import { noteOwnTrade } from "../chart/chart-live-price";

type Balances = Readonly<{ quote: bigint; meme: bigint }> | null;

export type CurveTradeSession = Readonly<{
  chain: LaunchpadChain;
  /** The accepted deployment the trades build against; aborts are read only from its launchpad package. */
  deployment: BlastDeployment;
  launchId: string;
  coinIconUrl?: string | null;
  /** The last curve read: `reading` until the first answer. */
  curve: CurveRead | Readonly<{ status: "reading" }>;
  /** The refresh that produced this read. */
  curveGeneration: number;
  /** The connected wallet's balances, once a wallet is connected. */
  balances: Balances;
  balancesPending?: boolean;
  refresh(): number;
  direction: TradeDirection;
  setDirection(direction: TradeDirection): void;
  /** Both directions' controllers, gated by `gateWhileUnresolved`: nothing new starts while a trade is unresolved. */
  controllers: Readonly<Record<TradeDirection, ActionController<CurveTradeInput>>>;
  /** What a completed trade's event said, by digest. */
  completed: Readonly<Record<string, CompletedTrade | "unavailable">>;
}>;

const Session = createContext<CurveTradeSession | null>(null);

export function useCurveTrade(): CurveTradeSession {
  const session = use(Session);
  if (!session) throw new Error("useCurveTrade needs a CurveTradeProvider.");
  return session;
}

/**
 * Owns both directions' trade controllers, the curve read, diagnostics, and
 * each Buy's verified outcome (its commitment before submission and its
 * report once completed) for one launch, above the terminal, so the trade
 * survives the rail moving between the desktop column and the mobile sheet.
 * Mount it under a `LaunchpadSignerProvider`.
 */
export function CurveTradeProvider({
  canSubmit,
  expectedWalletAddress,
  chain,
  launchId,
  coinIconUrl,
  report = reportCurveToAnalytics,
  reportOutcome = reportVerifiedOutcome,
  commitOutcome,
  ledger,
  onInvalidate,
  showPendingReceipt = false,
  initialCurve,
  controllers: provided,
  children,
}: Readonly<{
  canSubmit?: () => boolean;
  expectedWalletAddress?: string;
  chain: LaunchpadChain;
  launchId: string;
  coinIconUrl?: string | null;
  showPendingReceipt?: boolean;
  report?: (diagnostic: CurveDiagnostic) => void;
  /** Reports a completed Buy for server verification (default `reportVerifiedOutcome`); fire-and-forget. */
  reportOutcome?: (outcome: VerifiedOutcomeReport) => void;
  /** Commits a signed Buy's digest before submission (default `commitSignedOutcome`); fixed for the provider's lifetime. */
  commitOutcome?: (outcome: OutcomeReport) => void;
  ledger?: TradeLedger;
  /** Called with the read keys a completed trade invalidates (launch, curve, chart, activity, balances). */
  onInvalidate?: (keys: readonly string[]) => void;
  /** A curve already read, for rendering without a node. */
  initialCurve?: CurveRead;
  /** Controllers already created (tests); by default the provider creates them. */
  controllers?: Readonly<Record<TradeDirection, ActionController<CurveTradeInput>>>;
  children: ReactNode;
}>) {
  const signers = useLaunchpadSigners();
  const queries = useAppQueryClient();
  const captureToast = useCaptureSignerToast(signers);
  const shellBalances = useBalancesContext();
  const wallet = useCoinTradeWallet();
  const walletIdentity = wallet?.identity ?? "standalone";
  const [deployment] = useState(() => defineBlastDeployment(chain.manifest));
  const [confirmationToasts] = useState(() => new Map<string, ReturnType<typeof captureToast>>());
  const [controllers] = useState(() => provided ?? createCurveTradeControllers({
    canSubmit: expectedWalletAddress === undefined ? canSubmit : () => {
      const address = signers.current()?.address;
      return Boolean(address && normalizeSuiAddress(address) === normalizeSuiAddress(expectedWalletAddress) && canSubmit?.() !== false);
    },
    chain,
    signers,
    launchId,
    commitOutcome,
    captureReceipt(direction, signer) {
      const show = captureToast(signer);
      return ({ digest, explorerUrl, status }) => {
        if (status === "pending" && !showPendingReceipt) return;
        const title = status === "pending" ? "Trade sent" : direction === "buy" ? "Buy confirmed" : "Sell confirmed";
        const delivered = show(title, {
          href: explorerUrl ?? undefined,
          id: `curve-trade:${digest}`,
          transaction: { digest, side: direction, status },
        });
        if (delivered && status === "confirmed") confirmationToasts.set(digest, show);
      };
    },
  }));
  const [gated] = useState(() => gateWhileUnresolved(controllers));
  const [trades] = useState(() => ledger ?? tradeLedger());
  const [{ curve, generation: curveGeneration }, setCurveRead] = useState<Readonly<{ curve: CurveTradeSession["curve"]; generation: number }>>({
    curve: initialCurve ?? { status: "reading" },
    generation: 0,
  });
  const [refreshes, setRefreshes] = useState(0);
  const nextRefresh = useRef(0);
  const [balanceRead, setBalanceRead] = useState<Readonly<{ identity: string; value: Balances }> | null>(null);
  const balanceKey = `${walletIdentity}:${refreshes}`;
  const balances = balanceRead?.identity === balanceKey ? balanceRead.value : null;
  const balancesPending = Boolean(wallet?.identity && balanceRead?.identity !== balanceKey);
  usePublishHeldBalance(curve.status === "ok" ? curve.curve.launch.memeType : null, balances?.meme ?? null, wallet?.address);
  const [direction, setDirection] = useState<TradeDirection>("buy");
  const [completed, setCompleted] = useState<CurveTradeSession["completed"]>({});
  const refresh = useCallback(() => {
    const generation = ++nextRefresh.current;
    setRefreshes(generation);
    return generation;
  }, []);

  /*
   * Coming back to the tab re-reads the curve and the balances.
   *
   * Without this the rail's "not enough" warning is computed from a balance read once per wallet,
   * so a trader who deposits in another tab returns to a warning that is simply wrong and cannot
   * clear it -- every other refresh() path is behind the trade button. The press itself still
   * checks against a fresh read, so this makes the shown number honest; it does not make the
   * trade safe, which the preflight already did.
   *
   * refresh() rather than a balance-only read: it costs one extra curve read per focus, and a
   * curve that moved while the trader was away wants re-reading anyway. Splitting the two would
   * mean restructuring a read path the Home swap shares.
   *
   * `shouldRefreshOnFocus` holds the guards and the reasons for them.
   */
  const settledAt = useRef(0);
  useEffect(() => {
    if (!balancesPending) settledAt.current = Date.now();
  }, [balancesPending]);
  useEffect(() => {
    if (!wallet?.identity) return undefined;
    const refreshIfStale = () => {
      const allowed = shouldRefreshOnFocus({
        visible: document.visibilityState === "visible",
        wallet: true,
        settledAt: settledAt.current,
        now: Date.now(),
        phases: (["buy", "sell"] as const).map((key) => controllers[key].getState().phase),
      });
      if (allowed) refresh();
    };
    window.addEventListener("focus", refreshIfStale);
    document.addEventListener("visibilitychange", refreshIfStale);
    return () => {
      window.removeEventListener("focus", refreshIfStale);
      document.removeEventListener("visibilitychange", refreshIfStale);
    };
  }, [balancesPending, controllers, refresh, wallet?.identity]);
  const curveRef = useRef(curve);
  useEffect(() => {
    if (curve.status === "ok") curveRef.current = curve;
  }, [curve]);

  // The curve (and, once a wallet is connected, its balances) read fresh from the node.
  useEffect(() => {
    let current = true;
    void readCurve(chain.client, deployment, launchId, Date.now()).then(async (read) => {
      if (!current) return;
      setCurveRead({ curve: read, generation: refreshes });
      setBalanceRead(null);
      const signer = signers.current();
      // No curve or no signer means no balance to read: it settles as unknown, so no wallet skeleton waits forever.
      if (!signer || read.status !== "ok") {
        setBalanceRead({ identity: balanceKey, value: null });
        return;
      }
      try {
        const [quote, coin] = await Promise.all([
          chain.client.core.getBalance({ owner: signer.address, coinType: read.curve.launch.quoteType }),
          chain.client.core.getBalance({ owner: signer.address, coinType: read.curve.launch.memeType }),
        ]);
        if (current) setBalanceRead({ identity: balanceKey, value: { quote: BigInt(quote.balance.balance), meme: BigInt(coin.balance.balance) } });
      } catch {
        if (current) setBalanceRead({ identity: balanceKey, value: null });
      }
    });
    return () => {
      current = false;
    };
  }, [chain, deployment, launchId, refreshes, signers, balanceKey]);

  // A completed trade invalidates every affected read: this rail refreshes its own, the page the rest.
  const invalidateRef = useRef(onInvalidate);
  const balancesRef = useRef(shellBalances);
  useEffect(() => {
    balancesRef.current = shellBalances;
    invalidateRef.current = onInvalidate;
  }, [onInvalidate, shellBalances]);
  useEffect(() => {
    const stops = (["buy", "sell"] as const).map((key) =>
      controllers[key].onInvalidate((keys, checkpoint) => {
        if (checkpoint !== null) noteOwnTrade(launchId, checkpoint);
        refresh();
        invalidateRef.current?.(keys);
        void invalidateAfter(queries, { kind: "trade" }).catch(() => {});
        void Promise.resolve().then(() => balancesRef.current.changed()).catch(() => {});
      }),
    );
    return () => stops.forEach((stop) => stop());
  }, [controllers, refresh, queries, launchId]);

  // Diagnostics from each controller's state changes; completion, and a completed Buy's verified
  // outcome, only from the completed event.
  const { play } = useFeelSound();
  const reportRef = useRef(report);
  const outcomeRef = useRef(reportOutcome);
  useEffect(() => {
    reportRef.current = report;
    outcomeRef.current = reportOutcome;
  }, [report, reportOutcome]);
  useEffect(() => {
    const readCompletion = curveCompletionHandler({
      client: chain.client,
      deployment,
      launchId,
      ledger: trades,
      // The receipt and verified Buy report still use the completed event.
      decimals: (key) => {
        const read = curveRef.current;
        return key === "buy" ? (read.status === "ok" ? read.curve.decimals : null) : (read.status === "ok" ? read.curve.quote.decimals : null);
      },
      signer: () => signers.current(),
      reportOutcome: (outcome) => outcomeRef.current(outcome),
      onRead: (digest, read) => {
        setCompleted((entries) => ({ ...entries, [digest]: read }));
        if (read !== "unavailable") play({ kind: read.kind === "Bought" ? "buy" : "sell" });
        const show = confirmationToasts.get(digest);
        confirmationToasts.delete(digest);
        const id = `curve-trade:${digest}`;
        const latestCurve = curveRef.current;
        if (show && read !== "unavailable" && latestCurve.status === "ok" && hasActiveToast(id)) {
          const { title, options } = curveTradeToast(read, latestCurve.curve, explorerTransactionUrl(deployment, digest));
          show(title, { ...options, id, titleContent: <CurveTradeFill trade={read} curve={latestCurve.curve} iconUrl={coinIconUrl} /> });
        }
      },
    });
    return watchCurveTrades(controllers, {
      deployment,
      report: (diagnostic) => reportRef.current(diagnostic),
      refresh,
      onCompleted: readCompletion,
    });
  }, [chain, coinIconUrl, confirmationToasts, controllers, deployment, launchId, play, refresh, signers, trades]);

  return (
    <Session
      value={{ chain, deployment, launchId, coinIconUrl, curve, curveGeneration, balances, balancesPending, refresh, direction, setDirection, controllers: gated, completed }}
    >
      {children}
    </Session>
  );
}
