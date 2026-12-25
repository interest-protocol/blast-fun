"use client";

import type { QueryClient } from "@tanstack/react-query";
import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { defineBlastDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";


import { reportVerifiedOutcome, type VerifiedOutcomeReport } from "#web/modules/launchpad-telemetry/client.ts";
import type { OutcomeReport } from "@blast/core/modules/launchpad-telemetry/contracts.ts";

import type { ActionController } from "../transaction/controller";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";
import { playFeel } from "#web/components/blast-feel/feel-play.ts";
import { hasActiveToast } from "#web/components/blast-ui/toast-actions.ts";
import { useToast, type ToastCoin } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope } from "#web/components/social/SignInGate.tsx";
import { readTradeSettlement } from "#web/components/social/trade/trade-settlement.ts";
import { useCoinTradeWallet } from "./CoinTradeSignerProvider";
import { usePublishHeldBalance } from "./held-balance.tsx";
import { useLaunchpadSigners } from "../transaction/LaunchpadSignerProvider";
import { useCaptureSignerToast } from "../transaction/use-capture-signer-toast";
import type { LaunchpadChain } from "../transaction/preflight";

import { CurveTradeFill } from "./CurveTradeFill";
import { curveTradeTitle, type CompletedTrade } from "./completed-trade";
import { explorerTransactionUrl } from "../transaction/explorer";
import { currentDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { claimOwnTrade, dropOwnTrade, tradeToastId } from "#web/components/social/app-home/own-trades.ts";
import { tradeWords } from "#web/components/social/app-home/trade-receipt-toast.tsx";
import { useWarmThesisTurn } from "#web/components/social/theses/use-theses.ts";
import { useCaptureActiveWallet } from "#web/components/social/use-active-wallet.ts";
import type { TurnNews } from "#web/components/social/trade/trade-turns.ts";
import type { CurveTradeInput, TradeDirection } from "./curve-adapter";
import { readCurve, type CurveRead } from "./curve-read";
import { tradeLedger, type CurveDiagnostic, type TradeLedger } from "./diagnostics";

import { reportCurveToAnalytics, createCurveTradeControllers, followPendingTrade, leaveTrades, watchCurveTrades, curveCompletionHandler, gateWhileUnresolved, shouldRereadBalances, signatureOwner, type Controllers } from "./curve-trade-provider-model";
import { noteOwnTrade, onOwnTrade } from "../chart/chart-live-price";
import { lookForOpenTrades } from "./open-trade";
import { useOpenTrade, type LastTrade } from "./use-open-trade";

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
  /** Reads the balances alone, in place: the ones on screen stay until the new ones land. */
  rereadBalances(): void;
  direction: TradeDirection;
  setDirection(direction: TradeDirection): void;
  /** Both directions' controllers, gated by `gateWhileUnresolved`: nothing new starts while a trade is unresolved. */
  controllers: Readonly<Record<TradeDirection, ActionController<CurveTradeInput>>>;
  /** The wallet's last trade of this coin, while its end is not known and no form is on it. */
  lastTrade?: LastTrade | null;
  /** What a completed trade's event said, by digest. */
  completed: Readonly<Record<string, CompletedTrade | "unavailable">>;
}>;

const Session = createContext<CurveTradeSession | null>(null);

/** The wallet's spendable quote and launch coin, from the node. */
async function readBalances(chain: LaunchpadChain, owner: string, { quoteType, memeType }: Readonly<{ quoteType: string; memeType: string }>) {
  const [quote, coin] = await Promise.all([
    chain.client.core.getBalance({ owner, coinType: quoteType }),
    chain.client.core.getBalance({ owner, coinType: memeType }),
  ]);
  return { quote: BigInt(quote.balance.balance), meme: BigInt(coin.balance.balance) };
}

/** Looks for the wallet's open trades of a coin while the viewer stays, wherever on the site, and says each end in the message it already has. */
function useLookOn({ client, deployment, launchId, coins }: Readonly<{ client: LaunchpadChain["client"]; deployment: BlastDeployment; launchId: string; coins: ReadonlyMap<string, ToastCoin> }>) {
  const queries = useAppQueryClient();
  const toast = useToast();
  return (address: string, sameViewer: () => boolean) => lookForOpenTrades({ launchId, address }, (digest) => readTradeSettlement(client, digest), sameViewer, ({ digest, side }, end) => {
    const href = explorerTransactionUrl(deployment, digest, currentDevicePrefs().explorer) ?? undefined;
    if (end === "failed") return void toast("Trade failed on Sui", { ...failedToast(digest, side), href });
    const coin = coins.get(launchId);
    const words = coin ? tradeWords(side, end, coin) : { title: "Trade confirmed" };
    toast(words.title, { ...words, id: tradeToastId(digest), href, transaction: { digest, status: end, side, coin } });
    void invalidateAfter(queries, { kind: "trade" }).catch(() => {});
  });
}

const failedToast = (digest: string, side: TradeDirection) => ({
  id: tradeToastId(digest), tone: "error", sub: "No coins were traded.", transaction: { digest, status: "confirmed", side },
}) as const;

/**
 * Tells every balance and every panel of this coin about each settled trade, for the controllers' whole life: a trade
 * can settle after its dialog has gone, and the balances and the curve moved all the same.
 */
function announceTrades(queries: QueryClient, launchId: string, controllers: Controllers): Controllers {
  for (const side of ["buy", "sell"] as const) {
    controllers[side].onInvalidate((_keys, checkpoint) => {
      if (checkpoint !== null) noteOwnTrade(launchId, checkpoint);
      void invalidateAfter(queries, { kind: "trade" }).catch(() => {});
    });
  }
  return controllers;
}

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
  onTurn,
  showPendingReceipt = false,
  displayBalances = true,
  preflightOnly = false,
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
  /** Headless quick trades need only the fresh balances checked by the transaction adapter, and a closed dialog none: its last ones stay drawn. */
  displayBalances?: boolean;
  /** A direct, headless buy uses its fresh transaction read for the receipt too. */
  preflightOnly?: boolean;
  report?: (diagnostic: CurveDiagnostic) => void;
  /** Reports a completed Buy for server verification (default `reportVerifiedOutcome`); fire-and-forget. */
  reportOutcome?: (outcome: VerifiedOutcomeReport) => void;
  /** Commits a signed Buy's digest before submission (default `commitSignedOutcome`); fixed for the provider's lifetime. */
  commitOutcome?: (outcome: OutcomeReport) => void;
  ledger?: TradeLedger;
  /** Called with the read keys a completed trade invalidates (launch, curve, chart, activity, balances). */
  onInvalidate?: (keys: readonly string[]) => void;
  /** Hears that a trade waits for the wallet's trades before it, and that its turn has come; fixed for the provider's lifetime. */
  onTurn?: (now: TurnNews) => void;
  /** A curve already read, for rendering without a node. */
  initialCurve?: CurveRead;
  /** Controllers already created (tests); by default the provider creates them. */
  controllers?: Readonly<Record<TradeDirection, ActionController<CurveTradeInput>>>;
  children: ReactNode;
}>) {
  const signers = useLaunchpadSigners();
  const queries = useAppQueryClient();
  const captureToast = useCaptureSignerToast(signers);
  const captureWallet = useCaptureActiveWallet();
  const captureViewer = useCaptureViewerScope();
  const warmThesisTurn = useWarmThesisTurn();
  const wallet = useCoinTradeWallet();
  const walletIdentity = wallet?.identity ?? "standalone";
  const [deployment] = useState(() => defineBlastDeployment(chain.manifest));
  // The coin as last read, for a receipt that arrives after this render.
  const [tradedCoins] = useState(() => new Map<string, ToastCoin>());
  const [confirmationToasts] = useState(() => new Map<string, ReturnType<typeof captureToast>>());
  // `launch`: the coin as last read. A later read that fails says nothing new about which coins to count.
  const [{ curve, generation: curveGeneration, launch }, setCurveRead] = useState<Readonly<{
    curve: CurveTradeSession["curve"]; generation: number; launch: Extract<CurveRead, { status: "ok" }>["curve"]["launch"] | null;
  }>>({
    curve: initialCurve ?? { status: "reading" },
    generation: 0,
    launch: initialCurve?.status === "ok" ? initialCurve.curve.launch : null,
  });
  // Both sides can be open in the wallet at once, each for whoever pressed it.
  const [signatures] = useState(() => ({ buy: signatureOwner(), sell: signatureOwner() }));
  const lookOn = useLookOn({ client: chain.client, deployment, launchId, coins: tradedCoins });
  const [controllers] = useState(() => announceTrades(queries, launchId, provided ?? createCurveTradeControllers({
    canSubmit: (direction) => {
      if (!signatures[direction].isHere() || canSubmit?.() === false) return false;
      if (expectedWalletAddress === undefined) return true;
      const address = signers.current()?.address;
      return Boolean(address && normalizeSuiAddress(address) === normalizeSuiAddress(expectedWalletAddress));
    },
    chain,
    signers,
    launchId,
    commitOutcome,
    onTurn,
    onFreshCurve: preflightOnly ? (value) => setCurveRead({ curve: { status: "ok", curve: value }, generation: 0, launch: value.launch }) : undefined,
    captureReceipt(direction, signer, controller) {
      if (direction === "buy") warmThesisTurn();
      const show = captureToast(signer);
      const stillActive = captureWallet();
      signatures[direction].asked(() => {
        // Only an open signature has an owner: the next press may be another wallet's.
        if (controller.getState().phase !== "signing") return true;
        // A wallet that drops out for a moment is still the same one, and a form that is gone names none: only another
        // wallet, or the viewer leaving, ends it.
        const address = signers.current()?.address ?? signer.address;
        return show.sameViewer() && address === signer.address && stillActive(signer.address);
      });
      let followed = false;
      return ({ digest, explorerUrl, status }) => {
        if (status === "failed") {
          const id = tradeToastId(digest);
          dropOwnTrade(id);
          // The form says what failed. A toast that still says "sent" says it too.
          if (hasActiveToast(id)) show("Trade failed on Sui", { ...failedToast(digest, direction), href: explorerUrl ?? undefined });
          else if (show.same()) playFeel({ kind: "error" }, { id: digest });
          return;
        }
        if (status === "pending" && !showPendingReceipt) return;
        if (status === "pending" && !followed) {
          followed = true;
          // A wallet that drops out for a moment does not end it: only the viewer leaving does.
          followPendingTrade(chain.client, controller, digest, show.sameViewer, () => lookOn(signer.address, show.sameViewer));
        }
        const coin = tradedCoins.get(launchId);
        const words = coin ? tradeWords(direction, status, coin) : { title: status === "pending" ? "Trade sent" : "Trade confirmed" };
        const delivered = show(words.title, {
          ...words,
          id: tradeToastId(digest),
          href: explorerUrl ?? undefined,
          transaction: { digest, status, side: direction, coin },
        });
        if (!delivered) return;
        // The toast is the trader's proof of this trade, so the live tape leaves it out.
        if (coin) claimOwnTrade(tradeToastId(digest), coin.coinType, direction);
        if (status === "confirmed") confirmationToasts.set(digest, show);
      };
    },
  })));
  const [gated] = useState(() => gateWhileUnresolved(controllers));
  const [trades] = useState(() => ledger ?? tradeLedger());
  const [refreshes, setRefreshes] = useState(0);
  const nextRefresh = useRef(0);
  const [balanceRead, setBalanceRead] = useState<Readonly<{ identity: string; value: Balances }> | null>(null);
  // Every change of the trader's own, on this rail or elsewhere, makes the balances read before it wrong.
  const ownChanges = useWalletBalanceRevision();
  const balanceKey = displayBalances ? `${walletIdentity}:${refreshes}:${ownChanges}` : "hidden";
  const balances = balanceRead && (!displayBalances || balanceRead.identity === balanceKey) ? balanceRead.value : null;
  const quoteType = launch?.quoteType ?? null;
  const memeType = launch?.memeType ?? null;
  const balancesPending = displayBalances && Boolean(wallet?.identity && balanceRead?.identity !== balanceKey);
  usePublishHeldBalance(memeType, balances?.meme ?? null, displayBalances ? wallet?.address : null);
  const [direction, setDirection] = useState<TradeDirection>("buy");
  const [completed, setCompleted] = useState<CurveTradeSession["completed"]>({});
  const refresh = useCallback(() => {
    const generation = ++nextRefresh.current;
    setRefreshes(generation);
    return generation;
  }, []);
  const curveRef = useRef(curve);
  useEffect(() => {
    if (curve.status !== "ok") return;
    curveRef.current = curve;
    tradedCoins.set(launchId, { coinType: curve.curve.launch.memeType, symbol: curve.curve.symbol, iconUrl: coinIconUrl });
  }, [coinIconUrl, curve, launchId, tradedCoins]);

  /*
   * Coming back to the tab re-reads the wallet balances.
   *
   * Without this the rail's "not enough" warning is computed from a balance read once per wallet,
   * so a trader who deposits in another tab returns to a warning that is wrong and cannot clear it:
   * every other refresh() path is behind the trade button. The press itself still checks against a
   * fresh read, so this makes the shown number honest, not the trade safe.
   *
   * It reads the balances alone and writes them under the key already in use, rather than calling
   * refresh(). refresh() re-reads the curve too, which would blank the balance for the width of the
   * read -- skeleton, dead presets, a correct warning blinking off -- and would let a node read that
   * failed on a laptop waking up replace a working rail with "Trading couldn't load". Returning to a
   * tab is exactly when a read is most likely to fail, so that risk belongs behind a press, not here.
   */
  const rereading = useRef(false);
  const settledAt = useRef(0);
  const pending = useRef(balancesPending);
  const currentKey = useRef(balanceKey);
  useEffect(() => {
    pending.current = balancesPending;
    currentKey.current = balanceKey;
    if (!balancesPending) settledAt.current = Date.now();
  }, [balanceKey, balancesPending]);
  const rereadBalances = useCallback(() => {
    const read = curveRef.current;
    const signer = signers.current();
    if (read.status !== "ok" || !signer) return;
    rereading.current = true;
    /*
     * The key this re-read belongs to. Nothing cancels a read already on its way, and
     * `balancesPending` only covers a new key until that key's own read lands -- so a slow re-read
     * can land after a newer read and must not be written. Two ways that happens, both now routine
     * because a wallet popup closing fires `focus`: a trade completes and refreshes while this read
     * is out, and the stale number would undo the spend; or the wallet switches and one wallet's
     * balance would be stapled to another's key, which also publishes it as their held balance.
     */
    const key = currentKey.current;
    /* A promise chain, not an async function: the React Compiler does not support an async IIFE
       inside a hook, and the gate refuses it. */
    void readBalances(chain, signer.address, read.curve.launch).then((value) => {
      /* Written under the key already in use, so the number updates in place instead of going
         unknown and taking the balance line, the presets and the warning with it. */
      setBalanceRead((previous) => previous?.identity !== key ? previous : { identity: key, value });
    }).catch(() => {
      /* Keep the number we have. A read that failed has not disproved it, and a wifi hiccup on
         return must not empty a rail that was working. The press still checks for real. */
    }).finally(() => {
      rereading.current = false;
      settledAt.current = Date.now();
    });
  }, [chain, signers]);
  useEffect(() => {
    if (!displayBalances || !wallet?.identity) return undefined;
    const reread = () => {
      if (!shouldRereadBalances({
        visible: document.visibilityState === "visible",
        reading: rereading.current || pending.current,
        settledAt: settledAt.current,
        now: Date.now(),
      })) return;
      rereadBalances();
    };
    /* Both events: visibilitychange misses a click back from a wallet popup or another window,
       which fires only focus. They arrive as a pair, which is why `reading` has to count a read
       already on its way -- otherwise the second event of the pair reads again. */
    window.addEventListener("focus", reread);
    document.addEventListener("visibilitychange", reread);
    return () => {
      window.removeEventListener("focus", reread);
      document.removeEventListener("visibilitychange", reread);
    };
  }, [displayBalances, rereadBalances, wallet?.identity]);

  // The curve, read fresh from the node.
  useEffect(() => {
    if (preflightOnly) return;
    let current = true;
    void readCurve(chain.client, deployment, launchId, Date.now()).then((read) => {
      if (current) setCurveRead((last) => ({ curve: read, generation: refreshes, launch: read.status === "ok" ? read.curve.launch : last.launch }));
    });
    return () => {
      current = false;
    };
  }, [chain, deployment, launchId, refreshes, walletIdentity, preflightOnly]);

  // A trade whose form is gone: a headless trade has no form to say it in.
  const lastTrade = useOpenTrade({
    launchId,
    wallet,
    here: showPendingReceipt && curve.status === "ok",
    look: (address) => lookOn(address, captureViewer()),
    onOver: refresh,
  });
  useEffect(() => () => leaveTrades(controllers), [controllers]);

  // The wallet's balances, read on their own: a change made elsewhere never risks the curve on screen.
  const curveAnswered = curve.status !== "reading";
  useEffect(() => {
    if (preflightOnly || !displayBalances || !curveAnswered) return;
    let current = true;
    const signer = signers.current();
    // No curve or no signer means no balance to read: it settles as unknown, so no wallet skeleton waits forever.
    const read = signer && quoteType && memeType ? readBalances(chain, signer.address, { quoteType, memeType }).catch(() => null) : Promise.resolve(null);
    void read.then((value) => {
      if (current) setBalanceRead({ identity: balanceKey, value });
    });
    return () => {
      current = false;
    };
  }, [chain, signers, balanceKey, curveAnswered, quoteType, memeType, displayBalances, preflightOnly]);

  // A completed trade moves the curve too, so this rail reads it again, one made in another panel of this coin included.
  const invalidateRef = useRef(onInvalidate);
  useEffect(() => {
    invalidateRef.current = onInvalidate;
  }, [onInvalidate]);
  useEffect(() => {
    const stops = (["buy", "sell"] as const).map((key) =>
      controllers[key].onInvalidate((keys) => {
        if (displayBalances) refresh();
        invalidateRef.current?.(keys);
      }),
    );
    if (displayBalances) stops.push(onOwnTrade(launchId, refresh));
    return () => stops.forEach((stop) => stop());
  }, [controllers, displayBalances, refresh, launchId]);

  // Diagnostics from each controller's state changes; completion, and a completed Buy's verified
  // outcome, only from the completed event.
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
        const show = confirmationToasts.get(digest);
        confirmationToasts.delete(digest);
        const id = tradeToastId(digest);
        const latestCurve = curveRef.current;
        if (show && read !== "unavailable" && latestCurve.status === "ok" && hasActiveToast(id)) {
          show(curveTradeTitle(read, latestCurve.curve), {
            id,
            href: explorerTransactionUrl(deployment, digest, currentDevicePrefs().explorer) ?? undefined,
            titleContent: <CurveTradeFill trade={read} curve={latestCurve.curve} iconUrl={coinIconUrl} />,
            transaction: { digest, status: "confirmed", side: read.kind === "Bought" ? "buy" : "sell", coin: tradedCoins.get(launchId) },
          });
        }
      },
    });
    return watchCurveTrades(controllers, {
      deployment,
      report: (diagnostic) => reportRef.current(diagnostic),
      refresh,
      onCompleted: readCompletion,
    });
  }, [chain, coinIconUrl, confirmationToasts, controllers, deployment, launchId, refresh, signers, trades, tradedCoins]);

  return (
    <Session
      value={{ chain, deployment, launchId, coinIconUrl, curve, curveGeneration, balances, balancesPending, refresh, rereadBalances, direction, setDirection, controllers: gated, lastTrade, completed }}
    >
      {children}
    </Session>
  );
}
