"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, type ReactNode } from "react";

import { normalizeStructTag } from "@mysten/sui/utils";

import { kitToast, KitToastStrong } from "#web/components/blast-ui/kit/KitToast.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";

import { useSignInGate, useSocialViewer } from "../SignInGate";
import type { RowBuy } from "./phone-home-model";
import { NOT_SENT } from "./quick-buy-model";
import type { QuickBuyJob, QuickBuyOutcome, QuickBuyRunner } from "./QuickBuyRunner";
import { quickBuyStep, type HomeController } from "./use-home-controller";

type Runner = typeof QuickBuyRunner;
const lockKey = (buy: RowBuy) => normalizeStructTag(buy.action.coin.coin_type);

type TapCoin = Readonly<{ key: string; href: string; symbol: string }>;

/**
 * Home's ⚡: one tap buys. Signed out it opens sign-in; a second tap on a coin whose buy is in flight
 * does nothing; a short wallet shows feedback. Otherwise the button goes busy in place and the
 * runner (loaded on the first tap) buys on the shared trade path; the outcome is one kit toast.
 * `runner` must be rendered once, inside the shell (it reads the trade setup and wallet).
 */
export function useQuickBuy(home: HomeController): Readonly<{ tap: (buy: RowBuy, coin: TapCoin) => void; runner: ReactNode }> {
  const run = useShellActions();
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const router = useRouter();
  const [jobs, setJobs] = useState<readonly QuickBuyJob[]>([]);
  const [Runner, setRunner] = useState<Runner | null>(null);
  const loading = useRef(false);
  /** Taps made before the runner loaded. */
  const waiting = useRef<QuickBuyJob[]>([]);
  const next = useRef(0);
  const active = useRef(new Set<string>());
  const { buy: dispatch, buys } = home;

  const onSettled = useCallback((job: QuickBuyJob, outcome: QuickBuyOutcome) => {
    active.current.delete(lockKey(job.buy));
    dispatch({ type: outcome.kind === "ok" ? "success" : "failure", key: job.key });
    if (outcome.kind === "fallback") {
      kitToast({ tone: "err", text: "Quick Buy unavailable. Use Swap." }, { id: `quick-buy:${job.key}` });
      return;
    }
    if (outcome.kind === "failed" || outcome.kind === "cancelled") {
      kitToast({ tone: outcome.kind === "failed" ? "err" : "neutral", text: outcome.message }, { id: `quick-buy:${job.key}` });
      return;
    }
    if (outcome.toasted) return;
    const paid = `${job.buy.amount} ${job.buy.pill.coin}`;
    kitToast({
      text: outcome.sent
        ? <>Buying <KitToastStrong>{job.symbol}</KitToastStrong> for {paid}</>
        : <>Bought <KitToastStrong>{job.symbol}</KitToastStrong> for {paid}</>,
      num: true,
      action: { label: "View", href: job.href },
    }, { id: `quick-buy:${job.key}` });
  }, [dispatch]);

  const onDone = useCallback((job: QuickBuyJob) => setJobs((current) => current.filter((each) => each.id !== job.id)), []);

  const tap = (buy: RowBuy, coin: TapCoin) => {
    const key = lockKey(buy);
    const step = quickBuyStep({ signedIn: viewer.signedIn, busy: buys.busy.has(coin.key) || active.current.has(key) });
    if (step === "signIn") {
      if (!run("openSignIn")) router.push(gate.signInHref);
      return;
    }
    if (step === "wait") return;
    if (!buy.pill.enough) {
      const text = Number(buy.pill.amount) > 0 ? `Not enough ${buy.pill.coin}.` : "Set a quick buy amount.";
      kitToast({ tone: "err", text }, { id: "quick-buy-amount" });
      return;
    }
    active.current.add(key);
    next.current += 1;
    const job: QuickBuyJob = { id: next.current, key: coin.key, href: coin.href, symbol: coin.symbol, buy };
    dispatch({ type: "start", key: coin.key });
    setJobs((current) => [...current, job]);
    if (Runner) return;
    waiting.current.push(job);
    if (loading.current) return;
    loading.current = true;
    import("./QuickBuyRunner").then((module) => setRunner(() => module.QuickBuyRunner), () => {
      // Nothing was sent: every waiting tap stops.
      for (const each of waiting.current) {
        active.current.delete(lockKey(each.buy));
        dispatch({ type: "failure", key: each.key });
      }
      setJobs([]);
      kitToast({ tone: "err", text: NOT_SENT });
    }).finally(() => {
      loading.current = false;
      waiting.current = [];
    });
  };

  return { tap, runner: Runner ? <Runner jobs={jobs} onDone={onDone} onSettled={onSettled} /> : null };
}
