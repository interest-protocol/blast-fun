"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { NOT_SOLD } from "../quick-swap";
import { useTradeReceiptToast } from "../use-trade-receipt-toast";
import { saleKey, spend, type Spent } from "./portfolio-model";
import type { SellJob, SellOutcome, SellRunner } from "./SellRunner";
import type { TradeSettlement } from "../../trade/trade-kit";

const importSellRunner = () => import("./SellRunner");
type PendingSale = Readonly<{ job: SellJob; digest: string | null; recheck: () => Promise<TradeSettlement> }>;
const pendingStatus = async (): Promise<TradeSettlement> => "pending";

function releaseSale(current: ReadonlyMap<string, Spent>, job: SellJob): ReadonlyMap<string, Spent> {
  const key = saleKey(job.owner, job.key);
  const previous = current.get(key);
  if (!previous || previous.from !== job.from || previous.atoms < job.atoms) return current;
  return new Map(current).set(key, { from: previous.from, atoms: previous.atoms - job.atoms });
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
  const activeOwner = useRef<string | null>(null);
  const replan = useRef<(key: string) => void>(() => undefined);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const active = useRef(new Set<string>());
  // A second sale right after one lands is cut from what is left, not the read from before the first.
  const [spent, setSpent] = useState<ReadonlyMap<string, Spent>>(() => new Map());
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
      if (outcome.kind === "reverted") setSpent((current) => releaseSale(current, job));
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
    setSpent((current) => new Map(current).set(key, spend(current.get(key), job.from, job.atoms)));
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

  const bindOwner = useCallback((owner: string | null) => {
    activeOwner.current = owner;
    return () => { if (activeOwner.current === owner) activeOwner.current = null; };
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
      bindOwner, bindReplan, reserve, busy, clearBusy, spent, enqueue, recheckPendingSale, onSettled,
      currentOwner: () => activeOwner.current,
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
