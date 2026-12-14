"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { useShellPortfolioContext } from "#web/components/social/shell-portfolio-context.tsx";
import { NOT_SOLD } from "#web/components/social/app-home/quick-swap.ts";
import { useTradeReceiptToast } from "#web/components/social/app-home/use-trade-receipt-toast.tsx";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { saleKey, spend, type Spent } from "#web/components/social/app-home/portfolio/portfolio-model.ts";
import type { SellJob, SellOutcome, SellRunner } from "#web/components/social/app-home/portfolio/SellRunner.tsx";
import type { TradeSettlement } from "#web/components/social/trade/trade-kit.ts";

const importSellRunner = () => import("#web/components/social/app-home/portfolio/SellRunner.tsx");
type PendingSale = Readonly<{ job: SellJob; digest: string | null; recheck: () => Promise<TradeSettlement> }>;
const pendingStatus = async (): Promise<TradeSettlement> => "pending";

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

/**
 * A sale that sent nothing. A no in the wallet is a calm toast and keeps the plan and the selection; a failure says
 * so and re-plans. Earlier sales stay reserved until a newer balance read includes them.
 */
function unsentSell(job: SellJob, outcome: SellOutcome, replan: (key: string) => void): outcome is Extract<SellOutcome, { kind: "cancelled" | "failed" }> {
  if (outcome.kind === "cancelled") {
    kitToast({ tone: "neutral", text: outcome.message }, { id: `sell:${job.key}` });
    return true;
  }
  if (outcome.kind !== "failed") return false;
  replan(job.key);
  kitToast({ tone: "err", text: outcome.message }, { id: `sell:${job.key}` });
  return true;
}

function saleStopped(job: SellJob, outcome: SellOutcome, replan: (key: string) => void) {
  if (!unsentSell(job, outcome, replan)) kitToast({ text: "Quick Sell unavailable. Use Swap." }, { id: `sell:${job.key}` });
}

function notifyRevertedSale(job: SellJob, outcome: SellOutcome) {
  if (outcome.kind !== "reverted") return;
  kitToast({ tone: "err", text: <DiagnosticText message={outcome.message} />, wrapText: true }, { id: `sell:${job.key}` });
}

function saleReceipt(job: SellJob, status: "confirmed" | "pending", digest: string | null) {
  const { coin } = job;
  return {
    id: `sell:${job.key}`,
    coin: { coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url },
    side: "sell",
    status,
    digest,
  } as const;
}

// The shell owns submissions even while the header hands the drawer to a page.
function useSaleQueue() {
  const { refresh } = useShellPortfolioContext();
  const showReceipt = useTradeReceiptToast();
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

  const clearBusy = useCallback((key: string) => {
    active.current.delete(key);
    setBusy(new Set(active.current));
  }, []);

  const loadRunner = (job: SellJob) => {
    if (Runner) return;
    waiting.current.push(job);
    if (loading.current) return;
    loading.current = true;
    importSellRunner().then((module) => setRunner(() => module.SellRunner), () => {
      for (const queued of waiting.current) clearBusy(saleKey(queued.owner, queued.key));
      setJobs([]);
      kitToast({ tone: "err", text: NOT_SOLD });
    }).finally(() => {
      loading.current = false;
      waiting.current = [];
    });
  };
  const onSettled = useCallback((job: SellJob, outcome: SellOutcome) => {
    const key = saleKey(job.owner, job.key);
    const currentViewer = job.isCurrentViewer();
    const pending = pendingSales.current.get(key);
    if (outcome.kind === "confirmed" || outcome.kind === "reverted") {
      if (pending?.job.id !== job.id) return;
      pendingSales.current.delete(key);
      setSpent(current => outcome.kind === "reverted" ? releaseSale(current, job) : new Map(current));
      if (currentViewer) {
        refresh();
        notifyRevertedSale(job, outcome);
      }
      return;
    }
    clearBusy(key);
    if (outcome.kind !== "ok") {
      if (currentViewer) saleStopped(job, outcome, (coin) => replan.current(coin));
      return;
    }
    // A pending sale reserves the amount until the existing transaction can be checked.
    if (outcome.sent) pendingSales.current.set(key, { job, digest: outcome.digest, recheck: outcome.recheck ?? pendingStatus });
    setSpent((current) => new Map(current).set(key, {
      ...spend(current.get(key), job.from, job.atoms),
      owner: job.owner, coin: job.key, readAt: job.readAt ?? 0,
    }));
    if (!currentViewer) return;
    refresh();
    showReceipt(saleReceipt(job, outcome.sent ? "pending" : "confirmed", outcome.digest));
  }, [clearBusy, refresh, showReceipt]);

  const onDone = useCallback((job: SellJob) => setJobs((current) => current.filter((each) => each.id !== job.id)), []);

  const recheckPendingSale = async (scopedKey: string, isCurrentViewer: () => boolean, pending: PendingSale) => {
    const status = await pending.recheck().catch(() => "pending" as const);
    clearBusy(scopedKey);
    if (!isCurrentViewer() || pendingSales.current.get(scopedKey) !== pending) return;
    if (status === "failed") {
      onSettled({ ...pending.job, isCurrentViewer }, { kind: "reverted", message: diagnosticMessage("Sale failed on Sui. You can try again.", { code: "execution_failed" }) });
    } else if (status === "confirmed") {
      onSettled({ ...pending.job, isCurrentViewer }, { kind: "confirmed" });
      showReceipt(saleReceipt(pending.job, "confirmed", pending.digest));
    } else {
      showReceipt(saleReceipt(pending.job, "pending", pending.digest));
    }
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
    setBusy(new Set(active.current));
    return true;
  }

  function enqueue(job: SellJob) {
    setJobs((current) => [...current, job]);
    loadRunner(job);
  }

  return {
    actions: {
      bindOwner, bindReplan, reconcile, reserve, busy, clearBusy, spent, enqueue, recheckPendingSale, onSettled,
      isOwner: (owner: string) => surfaces.current.size > 0 && [...surfaces.current].every(surface => surface.owner === owner),
      pendingSale: (key: string) => pendingSales.current.get(key),
      nextId: () => ++next.current,
    },
    runner: Runner && jobs.length ? <Runner jobs={jobs} onDone={onDone} onSettled={onSettled} /> : null,
  };
}

const Sales = createContext<ReturnType<typeof useSaleQueue>["actions"] | null>(null);

export function PortfolioSales({ children }: Readonly<{ children: ReactNode }>) {
  const { actions, runner } = useSaleQueue();
  return <Sales value={actions}>{children}{runner}</Sales>;
}

export function usePortfolioSales() {
  const queue = useContext(Sales);
  if (!queue) throw new Error("PortfolioSales must surround the trading surface.");
  return queue;
}
