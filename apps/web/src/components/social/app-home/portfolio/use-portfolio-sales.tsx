"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { ShellPortfolio } from "#web/components/social/shell-portfolio-context-model.ts";
import { NOT_SENT } from "#web/components/social/app-home/quick-buy-model.ts";
import { notTraded, showFailedTrade, showTradeReceipt } from "#web/components/social/app-home/trade-receipt-toast.tsx";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { atomsGrouped, atomsValue, qty } from "@blast/core/web/format.ts";
import { saleKey, spend, type Spent } from "./portfolio-model.ts";
import type { QuickPay } from "../app-home-model";
import type { SellAllCoin } from "./sell-all-model.ts";
import type { SellJob, SellOutcome, SellRunner } from "./SellRunner.tsx";
import type { SellAllStep } from "#web/components/social/trade/sell-all-send.ts";
import type { TradeSettlement } from "#web/components/social/trade/trade-kit.ts";
import { followTrade, showTapEnd } from "#web/components/social/trade/trade-settlement.ts";

const importSellRunner = () => import("./SellRunner.tsx");
type PendingSale = Readonly<{ job: SellJob; digest: string | null; recheck: () => Promise<TradeSettlement> }>;
const pendingStatus = async (): Promise<TradeSettlement> => "pending";

/** A Sell all under way: its page can close and open again meanwhile. */
export type ManySale = Readonly<{ owner: string; payout: QuickPay; coins: readonly string[]; step: SellAllStep | null }>;

type Reservation = Spent & Readonly<{ owner: string; coin: string; readAt: number }>;

function releaseSale(current: ReadonlyMap<string, Reservation>, job: SellJob): ReadonlyMap<string, Reservation> {
  const key = saleKey(job.owner, job.key);
  const previous = current.get(key);
  if (!previous || previous.from !== job.from || previous.atoms < job.atoms) return current;
  const next = new Map(current);
  if (previous.atoms === job.atoms) next.delete(key);
  else next.set(key, { ...previous, atoms: previous.atoms - job.atoms });
  return next;
}

type Runner = typeof SellRunner;

/** One tap cannot finish the sale (a fee to accept): the coin's page can. */
const NOT_IN_ONE_TAP = "Open the coin to sell it.";
const SALE_FAILED = "It failed on Sui. You can try again.";

/**
 * A sale that sent nothing. A no in the wallet is a calm toast and keeps the plan and the selection; a failure says
 * so and re-plans. Earlier sales stay reserved until a newer balance read includes them.
 */
function unsentSell(job: SellJob, outcome: SellOutcome, replan: (key: string) => void, onShown: () => void): outcome is Extract<SellOutcome, { kind: "cancelled" | "failed" }> {
  const { symbol } = job.coin;
  if (outcome.kind === "cancelled") {
    showToast(notTraded("sell", symbol, outcome.message), { tone: "neutral", id: job.toast, onShown });
    return true;
  }
  if (outcome.kind !== "failed") return false;
  replan(job.key);
  // Nobody can say yet whether an unsure one was sold.
  showToast(outcome.unsure ? `${symbol}: ${outcome.message}` : notTraded("sell", symbol, outcome.message), { tone: "error", id: job.toast, onShown });
  return true;
}

function saleStopped(job: SellJob, outcome: SellOutcome, replan: (key: string) => void, onShown: () => void) {
  if (!unsentSell(job, outcome, replan, onShown)) showToast(notTraded("sell", job.coin.symbol, NOT_IN_ONE_TAP), { tone: "neutral", id: job.toast, onShown });
}

/** `1,180.13`, and every decimal of less than one coin, which would round to nothing. */
function soldText({ atoms, coin: { decimals } }: SellJob): string {
  const sold = atomsValue(atoms, decimals) ?? 0;
  return sold < 1 ? atomsGrouped(atoms, decimals) : qty(sold);
}

function saleReceipt(job: SellJob, status: "confirmed" | "pending", digest: string | null) {
  const { coin } = job;
  return {
    id: job.toast,
    coin: { coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url },
    side: "sell",
    status,
    digest,
    amount: soldText(job),
  } as const;
}

// The shell owns submissions even while the header hands the drawer to a page.
export function useSaleQueue(refresh: ShellPortfolio["refresh"]) {
  // Header and page can overlap for one commit while the drawer changes hands.
  const surfaces = useRef(new Set<{ owner: string | null }>());
  const replan = useRef<(key: string) => void>(() => undefined);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const active = useRef(new Set<string>());
  // A second sale right after one lands is cut from what is left, not the read from before the first.
  const [spent, setSpent] = useState<ReadonlyMap<string, Reservation>>(() => new Map());
  const pendingSales = useRef(new Map<string, PendingSale>());
  const [jobs, setJobs] = useState<readonly SellJob[]>([]);
  const [Runner, setRunner] = useState<Runner | null>(null);
  const loading = useRef(false);
  const waiting = useRef<SellJob[]>([]);
  const next = useRef(0);
  const [manySale, setManySale] = useState<ManySale | null>(null);

  /**
   * Ends a press. The lock opens now; the returned call frees the button, once the sale's toast says how it ended, so
   * from the press to the end there is always a sign.
   */
  const endPress = useCallback((key: string) => {
    active.current.delete(key);
    return () => setBusy((current) => {
      const rest = new Set(current);
      if (!active.current.has(key)) rest.delete(key);
      return rest;
    });
  }, []);

  const loadRunner = (job: SellJob) => {
    if (Runner) return;
    waiting.current.push(job);
    if (loading.current) return;
    loading.current = true;
    importSellRunner().then((module) => setRunner(() => module.SellRunner), () => {
      for (const queued of waiting.current) onSettled(queued, { kind: "failed", message: NOT_SENT });
      setJobs([]);
    }).finally(() => {
      loading.current = false;
      waiting.current = [];
    });
  };
  /** A sent sale has settled: the coin can be sold again, and its toast says how it ended. */
  const settlePending = useCallback((key: string, pending: PendingSale, status: "confirmed" | "failed", free?: () => void) => {
    if (pendingSales.current.get(key) !== pending) return;
    const { job, digest } = pending;
    pendingSales.current.delete(key);
    const onShown = () => {
      free?.();
      job.show(status, SALE_FAILED);
    };
    setSpent((current) => status === "failed" ? releaseSale(current, job) : new Map(current));
    refresh();
    if (status === "confirmed") showTradeReceipt({ ...saleReceipt(job, "confirmed", digest), onShown });
    else showFailedTrade(job.toast, digest, diagnosticMessage(notTraded("sell", job.coin.symbol, SALE_FAILED), { code: "execution_failed" }), onShown);
  }, [refresh]);

  const onSettled = useCallback((job: SellJob, outcome: SellOutcome) => {
    const key = saleKey(job.owner, job.key);
    const currentViewer = job.isCurrentViewer();
    const freeButton = endPress(key);
    const free = () => {
      freeButton();
      showTapEnd(job.show, outcome, currentViewer, NOT_IN_ONE_TAP);
    };
    if (!currentViewer) {
      dismissToast(job.toast);
      free();
    }
    if (outcome.kind !== "ok") {
      if (currentViewer) saleStopped(job, outcome, (coin) => replan.current(coin), free);
      return;
    }
    // A pending sale reserves the amount until the existing transaction can be checked.
    if (outcome.sent) {
      const pending = { job, digest: outcome.digest, recheck: outcome.recheck ?? pendingStatus };
      pendingSales.current.set(key, pending);
      const waiting = () => job.isCurrentViewer() && pendingSales.current.get(key) === pending;
      if (outcome.recheck) void followTrade(outcome.recheck, waiting).then((status) => {
        // Settled from the drawer meanwhile: its words have ended.
        if (pendingSales.current.get(key) !== pending) return;
        if (status !== "pending" && job.isCurrentViewer()) settlePending(key, pending, status);
        else job.show("unknown");
      });
    }
    setSpent((current) => new Map(current).set(key, {
      ...spend(current.get(key), job.from, job.atoms),
      owner: job.owner, coin: job.key, readAt: job.readAt ?? 0,
    }));
    if (!currentViewer) return;
    refresh();
    showTradeReceipt({ ...saleReceipt(job, outcome.sent ? "pending" : "confirmed", outcome.digest), onShown: free });
  }, [endPress, refresh, settlePending]);

  /** Sell all sold these: what is left of each is cut from the read it was sold by. */
  const onManySold = useCallback((owner: string, coins: readonly SellAllCoin[], readAt: number) => {
    setSpent((current) => {
      const next = new Map(current);
      for (const { coinType, balance, atoms } of coins) {
        const key = saleKey(owner, coinType);
        next.set(key, { ...spend(next.get(key), balance, BigInt(atoms)), owner, coin: coinType, readAt });
      }
      return next;
    });
    refresh();
  }, [refresh]);

  const onDone = useCallback((job: SellJob) => setJobs((current) => current.filter((each) => each.id !== job.id)), []);

  const recheckPendingSale = async (scopedKey: string, isCurrentViewer: () => boolean, pending: PendingSale) => {
    const status = await pending.recheck().catch(() => "pending" as const);
    const free = endPress(scopedKey);
    if (!isCurrentViewer() || pendingSales.current.get(scopedKey) !== pending) return free();
    if (status === "pending") showTradeReceipt({ ...saleReceipt(pending.job, "pending", pending.digest), onShown: free });
    else settlePending(scopedKey, pending, status, free);
  };

  // An equal balance later may be a new deposit. Retire a confirmed debit once a newer
  // full snapshot shows the position changed or disappeared. A pending digest still blocks it.
  const reconcile = useCallback((owner: string, coins: readonly PortfolioCoin[], readAt: number) => {
    const balances = new Map(coins.map(coin => [coin.coin_type, coin.balance]));
    const pending = new Set(pendingSales.current.keys());
    setSpent(current => {
      const next = new Map(current);
      for (const [key, sale] of current) {
        if (sale.owner === owner && readAt > sale.readAt && !pending.has(key) && balances.get(sale.coin) !== sale.from) next.delete(key);
      }
      return next.size === current.size ? current : next;
    });
  }, []);

  const bindOwner = useCallback((owner: string | null) => {
    const surface = { owner };
    surfaces.current.add(surface);
    return () => { surfaces.current.delete(surface); };
  }, []);
  const bindReplan = useCallback((plan: (key: string) => void) => {
    replan.current = plan;
    return () => { if (replan.current === plan) replan.current = () => undefined; };
  }, []);

  function reserve(key: string) {
    if (active.current.has(key)) return false;
    active.current.add(key);
    setBusy((current) => new Set(current).add(key));
    return true;
  }

  function enqueue(job: SellJob) {
    setJobs((current) => [...current, job]);
    loadRunner(job);
  }

  return {
    actions: {
      bindOwner, bindReplan, reconcile, reserve, busy, endPress, spent, enqueue, recheckPendingSale, onSettled, manySale, setManySale, onManySold,
      isOwner: (owner: string) => surfaces.current.size > 0 && [...surfaces.current].every(surface => surface.owner === owner),
      pendingSale: (key: string) => pendingSales.current.get(key),
      nextId: () => ++next.current,
    },
    runner: Runner && jobs.length ? <Runner jobs={jobs} onDone={onDone} onSettled={onSettled} /> : null,
  };
}

export const Sales = createContext<ReturnType<typeof useSaleQueue>["actions"] | null>(null);

export function usePortfolioSales() {
  const queue = useContext(Sales);
  if (!queue) throw new Error("ShellPortfolioProvider must surround the trading surface.");
  return queue;
}
