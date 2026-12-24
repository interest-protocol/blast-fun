"use client";

import { accountSwitchPending } from "../account-selection.ts";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { normalizeStructTag } from "@mysten/sui/utils";

import { showTrade } from "#web/components/blast-feel/trade-show.ts";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { quickBuyWaitText, showQuickBuyWalletPending } from "#web/components/blast-ui/kit/quick-buy-wallet.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";

import { diagnosticMessage } from "#web/lib/errors.ts";

import { warmTrade } from "../trade/load-trade";
import { useTradeKit } from "../feed-ui/shell-bridge";
import { encodeTradeAction } from "../coins/swap-model";
import { useCaptureViewerScope, useSignInGate, useSocialViewer } from "../SignInGate";
import type { RowBuy } from "./phone-home-model";
import { NOT_SENT } from "./quick-buy-model";
import { followTurn, LEFT_IN_LINE, showBuyResult, showLeftBuy, type BuyOwner } from "./quick-buy-result";
import { quickBuySwap } from "./quick-swap";
import { showTapEnd } from "../trade/trade-settlement";
import { quickBaseRoute, readQuickWallet, reviewAction } from "./quick-pay-route";
import { amountWithSymbol } from "../coins/pay-route";
import type { TradeKit } from "../trade/trade-kit";
import { NotSent } from "../trade/trade-turns.ts";
import type { QuickBuyJob, QuickBuyOutcome, QuickBuyRunner } from "./QuickBuyRunner";
import { quickBuyPress, type QuickBuys } from "./use-home-controller";
import { useHomeWalletIdentity } from "./use-trading-portfolio";
import { alreadyTrading, buyReceipt, dismissLeftTrades, notTraded, showTradeStarted } from "./trade-receipt-toast.tsx";

/** How long a finished sign-out may take to render signed out before sign-in stops waiting for it. */
const SIGN_IN_AFTER_SIGN_OUT_MS = 10_000;
/** After a sign-out that threw while the session still shows: only long enough for an ended session to render. */
const SIGN_IN_AFTER_FAILED_SIGN_OUT_MS = 1_000;

/** When a sign-in waiting on a sign-out stops waiting. Called from a click, never in render. */
function signInDeadline(ms: number): number {
  return Date.now() + ms;
}

/** One tap cannot finish the buy (a fee to accept, a sale to join): the coin's page can. */
const NOT_IN_ONE_TAP = "Open the coin to buy it.";

type Runner = typeof QuickBuyRunner;
const loadRunner = () => import("./QuickBuyRunner");
function warmCurveBuy() {
  void loadRunner().catch(() => undefined);
}

/** Only an affordable, signing row with a known balance can preload its route code. */
export function quickBuyPill(buy: RowBuy | null) {
  if (!buy || (!buy.pill.enough && !buy.pill.routes) || buy.pill.held == null || !buy.pill.signs) return buy?.pill ?? null;
  return { ...buy.pill, onIntent: buy.route === "curve" ? warmCurveBuy : warmTrade };
}

const lockKey = (buy: RowBuy) => normalizeStructTag(buy.action.coin.coin_type);

type TapCoin = Readonly<{
  key: string; href: string; symbol: string; walletAddress?: string;
  /** How the coin trades is still being read: the press shows and holds its lock at once, and buys with this answer. */
  route?: Promise<RowBuy | null>;
}>;

/** The buys on their way, by wallet and coin: a second press on the same coin buys nothing, wherever it is made. */
const buying = new Set<string>();
const buyLock = (wallet: string, buy: RowBuy) => `${wallet} ${lockKey(buy)}`;

/** A Home buy button, including the desktop shortcut for choosing a different amount. */
export type HomeBuyPress = (buy: RowBuy, coin: TapCoin, dialog: boolean) => void;

export type QuickBuyTap = (buy: RowBuy, coin: TapCoin) => void;

function quickBuyError(id: string, text: string, code: string, onShown?: () => void) {
  const message = diagnosticMessage(text, { code });
  showToast(message, { tone: "error", id, onShown });
}

/** A bolt the wallet cannot cover: say what is missing. */
function shortPillError(buy: RowBuy) {
  if (Number(buy.pill.amount) > 0) quickBuyError("quick-buy-amount", `Not enough ${buy.pill.coin}.`, "insufficient_balance");
  else quickBuyError("quick-buy-amount", "Set a Quick Buy amount.", "invalid_amount");
}

/**
 * A ⚡ on a pool coin whose Quick Buy coin was short: read the wallet again, then pay the Quick Buy
 * coin after all, or the other base coin at the router's price for the Quick Buy amount, or open
 * the trade sheet on the one coin that could pay.
 */
async function routedSwap(kit: TradeKit | null, buy: RowBuy, job: QuickBuyJob): Promise<QuickBuyOutcome> {
  if (!kit?.signedIn || !job.isCurrentViewer()) return { kind: "fallback" };
  try {
    const wallet = await readQuickWallet(kit, buy);
    if ("failed" in wallet) return { kind: "failed", message: wallet.failed };
    const plan = await quickBaseRoute(kit, buy, wallet, (coin, atoms) => reviewAction(buy, coin, atoms));
    if (plan.kind === "failed" || plan.kind === "review") return plan;
    if (plan.kind === "direct") return await quickBuySwap(kit, job);
    const { coin, atoms } = plan;
    const outcome = await quickBuySwap(kit, job, { coinType: coin.coinType, symbol: coin.symbol, decimals: coin.decimals, atoms });
    return outcome.kind === "ok" ? { ...outcome, paid: amountWithSymbol(atoms, coin.decimals, coin.symbol) } : outcome;
  } catch {
    return { kind: "failed", message: "Couldn’t check the buy. See your activity before trying again.", unsure: true };
  }
}

/**
 * Home's ⚡: one tap buys. Signed out it opens sign-in; a second tap on a coin whose buy is in flight
 * buys nothing and says so; a short wallet shows feedback; a buy that signs waits for the verified signing wallet
 * (the press explains and sends nothing). Otherwise the button goes busy in place, the coin itself or one toast says
 * what is being bought, and the shared trade path buys. The outcome is told in the same place, by a toast where the
 * coin cannot, and only then is the button free: from the press to the outcome there is always a sign.
 * `runner` must be rendered once, inside the shell (it reads the trade setup and wallet).
 * A pool buy that still waits ends with its page. One from the wallet in the shell goes on: turning a phone, or
 * opening Home, takes that wallet away without the trader leaving anything.
 */
export function useQuickBuy(quickBuys: QuickBuys, owner: BuyOwner): Readonly<{ tap: QuickBuyTap; runner: ReactNode; waitText: string | null }> {
  const run = useShellActions();
  const kit = useTradeKit();
  const viewer = useSocialViewer();
  const { address, walletPending, reconnect, reconnected, walletCount } = useHomeWalletIdentity();
  // The first render draws a guest's Buy for everyone (`walletPending` is false): a press on it still waits for the session.
  const pressWaits = walletPending || viewer.sessionPending === true;
  const captureViewer = useCaptureViewerScope();
  const gate = useSignInGate();
  const router = useRouter();
  const [jobs, setJobs] = useState<readonly QuickBuyJob[]>([]);
  /**
   * Sign-in waits for the signed-out viewer to render: the sheet ignores an open while it still sees a
   * session. Holds a deadline, so a sign-out that never lands cannot pop sign-in on a later one.
   */
  const signInBy = useRef(0);
  const signedIn = useRef(viewer.signedIn);
  useLayoutEffect(() => {
    signedIn.current = viewer.signedIn;
  }, [viewer.signedIn]);
  const [Runner, setRunner] = useState<Runner | null>(null);
  const loading = useRef(false);
  /** Taps made before the runner loaded. */
  const waiting = useRef<QuickBuyJob[]>([]);
  const next = useRef(0);
  /** Curve buys on their way: they run in `runner`, so they end with it. */
  const running = useRef(new Set<QuickBuyJob>());
  const mounted = useRef(false);
  /** Ends the pool buys that still wait when this page is left. */
  const leaving = useRef<AbortController | null>(null);
  useEffect(() => {
    const jobs = running.current;
    const leave = new AbortController();
    leaving.current = leave;
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (owner === "page") leave.abort(new NotSent(LEFT_IN_LINE.page));
      for (const job of jobs) {
        buying.delete(buyLock(job.walletAddress, job.buy));
        showLeftBuy(job, owner);
      }
      jobs.clear();
      setJobs([]);
    };
  }, [owner]);
  const { buy: dispatch } = quickBuys;

  const onSettled = useCallback((job: QuickBuyJob, outcome: QuickBuyOutcome) => {
    const currentViewer = job.isCurrentViewer();
    // The lock against a second buy waits for no toast.
    buying.delete(buyLock(job.walletAddress, job.buy));
    running.current.delete(job);
    const free = () => {
      dispatch({ type: outcome.kind === "ok" ? (outcome.sent ? "submitted" : "success") : "failure", key: job.key });
      showTapEnd(job.show, outcome, currentViewer, NOT_IN_ONE_TAP);
    };
    if (!currentViewer) {
      dismissToast(job.toast);
      free();
      return;
    }
    if (outcome.kind === "fallback") {
      quickBuyError(job.toast, notTraded("buy", job.buy.action.coin.symbol, NOT_IN_ONE_TAP), "quick_buy_unavailable", free);
      return;
    }
    if (outcome.kind === "review") {
      // Only a coin a tap cannot route on its own could pay: the trade sheet shows the route first.
      showToast(outcome.message, { tone: "neutral", id: job.toast, onShown: free });
      if (!run("openTrade", encodeTradeAction(outcome.action)) && job.href) router.push(job.href);
      return;
    }
    showBuyResult(job, outcome, free);
  }, [dispatch, run, router]);

  // A wallet that checks out (a background recheck, or a link made elsewhere) retires any reconnect
  // or sign-in-again notice: it no longer describes the trader's wallet.
  useEffect(() => {
    if (address) dismissToast("quick-buy-wallet");
  }, [address]);
  // Another viewer never sees the trades the last one left on their way.
  useEffect(dismissLeftTrades, [viewer.signedIn, viewer.sessionIdentity, viewer.callsign]);
  // Signing out (from the menu, or a sign-out that threw after the session ended) retires them too.
  useEffect(() => {
    if (!viewer.signedIn) dismissToast("quick-buy-wallet");
  }, [viewer.signedIn]);

  const onDone = useCallback((job: QuickBuyJob) => setJobs((current) => current.filter((each) => each.id !== job.id)), []);

  const openSignIn = () => {
    if (!run("openSignIn")) router.push(gate.signInHref);
  };

  /**
   * No wallet on this account signs here even after a reconnect: a fresh sign-in pairs one again.
   * Signs out only the viewer who saw the notice, and opens sign-in once the signed-out viewer has
   * rendered. Already signed out (from the menu meanwhile), it just opens sign-in.
   */
  const signInAgain = async (isCurrentViewer: () => boolean) => {
    if (!signedIn.current || !viewer.signOut) {
      openSignIn();
      return;
    }
    if (!isCurrentViewer()) return;
    // Armed with no deadline while the sign-out runs, however long it takes: a signed-out render
    // meanwhile opens sign-in, and so does a sign-out that throws after the session ended.
    signInBy.current = Number.POSITIVE_INFINITY;
    try {
      await viewer.signOut();
    } catch {
      if (!signedIn.current) return; // The session ended anyway: the effect below opened, or will open, sign-in.
      // Still signed in: a menu sign-out later must not pop sign-in unasked.
      signInBy.current = signInDeadline(SIGN_IN_AFTER_FAILED_SIGN_OUT_MS);
      showToast(diagnosticMessage("Sign-out didn’t finish. Try again.", { code: "sign_out_failed" }), {
        tone: "error",
        id: "quick-buy-wallet",
        action: { label: "Try again", onClick: () => void signInAgain(isCurrentViewer) },
      });
      return;
    }
    if (signInBy.current === 0) return; // The signed-out render already opened sign-in.
    if (signedIn.current) {
      // Signed out, not yet rendered: the effect below opens sign-in once it does, within the window.
      signInBy.current = signInDeadline(SIGN_IN_AFTER_SIGN_OUT_MS);
      return;
    }
    signInBy.current = 0;
    openSignIn();
  };
  useEffect(() => {
    if (viewer.signedIn || signInBy.current === 0) return;
    const due = Date.now() <= signInBy.current;
    signInBy.current = 0;
    // The shell's sign-in sheet; the click path falls back to the sign-in page when none is mounted.
    if (due) run("openSignIn");
  }, [viewer.signedIn, run]);

  const tap: QuickBuyTap = (buy, coin) => {
    const walletAddress = coin.walletAddress ?? address;
    const lock = buyLock(walletAddress ?? "", buy);
    const busy = quickBuys.read().busy.has(coin.key) || buying.has(lock);
    const press = accountSwitchPending() ? "walletPending" : quickBuyPress({
      signedIn: viewer.signedIn,
      busy,
      enough: buy.pill.enough,
      routes: buy.pill.routes === true,
      join: buy.route === "join",
      walletPending: pressWaits,
      wallet: Boolean(walletAddress),
      reconnected,
    });
    switch (press) {
      case "signIn":
        openSignIn();
        return;
      case "wait":
        if (busy) alreadyTrading("buy", coin.symbol);
        return;
      case "short":
        shortPillError(buy);
        return;
      case "join":
        if (!run("openTrade", encodeTradeAction(buy.action))) router.push(coin.href);
        return;
      case "walletPending":
        // Only a buy that signs waits for the verified signing wallet; an early press sends nothing.
        showQuickBuyWalletPending(viewer.signedIn);
        return;
      case "reconnect":
        // The signer is not one the account lists, or its read failed: read both again. The ⚡
        // waits while they load, and the next tap buys once the wallet checks out.
        reconnect(() => quickBuyError("quick-buy-wallet", "Your Blast wallet couldn’t load. Tap ⚡ to try again.", "wallet_identity_unavailable"));
        showToast("Reconnecting your Blast wallet. Try again in a moment.", { tone: "neutral", id: "quick-buy-wallet" });
        return;
      case "signInAgain": {
        const isCurrentViewer = captureViewer();
        showToast(walletCount === 0
          ? "Your Blast account has no wallet yet. Sign in again to trade."
          : "This wallet isn’t on your Blast account. Sign in again to trade.", {
          tone: "neutral",
          id: "quick-buy-wallet",
          action: { label: "Sign in", onClick: () => void signInAgain(isCurrentViewer) },
        });
        return;
      }
      case "buy":
        break;
    }
    if (!walletAddress) return;
    buying.add(lock);
    next.current += 1;
    const { pill } = buy;
    const isCurrentViewer = captureViewer();
    const turn = followTurn(showTrade({ side: "buy", coin: lockKey(buy), symbol: coin.symbol, wallet: walletAddress, amount: `${pill.amount} ${pill.coin}`, routed: pill.routes === true, iconUrl: buy.action.coin.icon_url }));
    const toast = showTradeStarted(buyReceipt(buy), isCurrentViewer);
    const job: QuickBuyJob = { id: next.current, key: coin.key, buy, walletAddress, isCurrentViewer, href: coin.href, toast, ...turn, left: leaving.current?.signal };
    dispatch({ type: "start", key: coin.key });
    if (!coin.route) return submit(job);
    void coin.route.then((routed) => routed && isCurrentViewer() ? submit({ ...job, buy: routed }) : onSettled(job, { kind: "fallback" }));
  };

  const submit = (job: QuickBuyJob) => {
    const { buy } = job;
    if (buy.route === "swap") {
      void (buy.pill.routes ? routedSwap(kit, buy, job) : quickBuySwap(kit, job)).then((outcome) => onSettled(job, outcome));
      return;
    }
    // The page that would run it is gone: nothing was sent.
    if (!mounted.current) return onSettled(job, { kind: "failed", message: NOT_SENT });
    running.current.add(job);
    setJobs((current) => [...current, job]);
    if (Runner) return;
    waiting.current.push(job);
    if (loading.current) return;
    loading.current = true;
    loadRunner().then((module) => setRunner(() => module.QuickBuyRunner), () => {
      // Nothing was sent: every waiting tap stops.
      for (const each of waiting.current) if (running.current.has(each)) onSettled(each, { kind: "failed", message: NOT_SENT });
      setJobs([]);
    }).finally(() => {
      loading.current = false;
      waiting.current = [];
    });
  };

  return {
    tap,
    waitText: walletPending ? quickBuyWaitText(viewer.signedIn) : null,
    runner: Runner ? <Runner jobs={jobs} onDone={onDone} onSettled={onSettled} /> : null,
  };
}
