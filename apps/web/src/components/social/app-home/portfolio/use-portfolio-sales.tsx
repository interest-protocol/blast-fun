"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import type { TradeShow } from "#web/components/blast-feel/trade-show.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { ShellPortfolio } from "#web/components/social/shell-portfolio-context-model.ts";
import { FAILED_ON_SUI, notTraded, showFailedTrade, showLostTrade, showNotTraded, showTradeReceipt } from "#web/components/social/app-home/trade-receipt-toast.tsx";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { atomsGrouped, atomsValue, qty } from "@blast/core/web/format.ts";
import { saleKey, spend, type Spent } from "./portfolio-model.ts";
import type { TradeLook } from "#web/components/social/trade/trade-kit.ts";
import type { PressEnd } from "#web/components/social/trade/trade-rounds.ts";
import { followTrade, NOBODY_KNOWS, showTapEnd } from "#web/components/social/trade/trade-settlement.ts";
import type { SellAllStep } from "#web/components/social/trade/sell-all-send.ts";
import type { QuickPay } from "../app-home-model.ts";
import type { SellAllCoin } from "./sell-all-model.ts";

/** One preset press: the coin, how it trades, and exactly what it sells. */
export type SellJob = Readonly<{
  key: string;
  owner: string;
  isCurrentViewer: () => boolean;
  coin: Readonly<{ coin_type: string; symbol: string; decimals: number; icon_url: string | null }>;
  /** Its curve, while it trades there. */
  launchId?: string;
  atoms: bigint;
  payout: QuickPay;
  slippageBps: number;
  /** The balance read the sale was cut from (`Spent`). */
  from: string;
  readAt?: number;
  show: TradeShow;
  /** The press's toast (`showTradeStarted`). */
  toast: string;
}>;

/** By then a sale on its way has ended. After it, a press is shown the coin's own form, which can ask before a second one. */
const TAKES_MS = 2 * 60_000;
type PendingSale = Readonly<{ job: SellJob; digest: string; atMs: number; recheck: () => Promise<TradeLook> }>;

/** A Sell all under way: its page can close and open again meanwhile. `id`: its message's. */
export type ManySale = Readonly<{ id: string; owner: string; payout: QuickPay; coins: readonly string[]; step: SellAllStep | null }>;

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

/** One tap cannot finish the sale (a fee to accept): the coin's page can. */
const NOT_IN_ONE_TAP = "Open the coin to sell it.";

/**
 * A sale that sent nothing. A no in the wallet keeps the plan and the selection; a failure re-plans. Earlier sales stay
 * reserved until a newer balance read includes them.
 */
function saleStopped(job: SellJob, end: Exclude<PressEnd, { kind: "ok" }>, replan: (key: string) => void, onShown: () => void) {
  const { symbol } = job.coin;
  if (end.kind === "failed") replan(job.key);
  if (end.kind === "failed" || end.kind === "cancelled") return showNotTraded({ id: job.toast, side: "sell", symbol, end, onShown });
  showToast(notTraded("sell", symbol, NOT_IN_ONE_TAP), { tone: "neutral", id: job.toast, onShown });
}

/** `1,180.13`, and every decimal of less than one coin, which would round to nothing. */
function soldText({ atoms, coin: { decimals } }: SellJob): string {
  const sold = atomsValue(atoms, decimals) ?? 0;
  return sold < 1 ? atomsGrouped(atoms, decimals) : qty(sold);
}

function saleReceipt(job: SellJob, status: "confirmed" | "pending", digest: string) {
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

  /** A sent sale has settled, or nobody can say more: the coin can be sold again, and its toast says how it ended. */
  const settlePending = useCallback((key: string, pending: PendingSale, status: Exclude<TradeLook, "pending">, free?: () => void) => {
    if (pendingSales.current.get(key) !== pending) return;
    const { job, digest } = pending;
    pendingSales.current.delete(key);
    const onShown = () => {
      free?.();
      if (status === "gone") job.show("unknown", NOBODY_KNOWS.message);
      else job.show(status, FAILED_ON_SUI);
    };
    // Only a sale that landed took the coins: after any other end the wallet's balance is what there is to sell.
    setSpent((current) => status === "confirmed" ? new Map(current) : releaseSale(current, job));
    refresh();
    if (status === "gone") return showLostTrade({ ...saleReceipt(job, "pending", digest), onShown });
    if (status === "confirmed") showTradeReceipt({ ...saleReceipt(job, "confirmed", digest), onShown });
    else showFailedTrade({ ...saleReceipt(job, "confirmed", digest), message: diagnosticMessage(notTraded("sell", job.coin.symbol, FAILED_ON_SUI), { code: "execution_failed" }), onShown });
  }, [refresh]);

  const onSettled = useCallback((job: SellJob, outcome: PressEnd) => {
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
      const pending = { job, digest: outcome.digest, atMs: Date.now(), recheck: outcome.recheck };
      pendingSales.current.set(key, pending);
      const waiting = () => job.isCurrentViewer() && pendingSales.current.get(key) === pending;
      void followTrade(outcome.recheck, waiting).then((status) => {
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

  const recheckPendingSale = async (scopedKey: string, isCurrentViewer: () => boolean, pending: PendingSale) => {
    const status = await pending.recheck().catch(() => "pending" as const);
    const free = endPress(scopedKey);
    if (!isCurrentViewer() || pendingSales.current.get(scopedKey) !== pending) return free();
    if (status !== "pending") return settlePending(scopedKey, pending, status, free);
    if (Math.abs(Date.now() - pending.atMs) < TAKES_MS) return showTradeReceipt({ ...saleReceipt(pending.job, "pending", pending.digest), onShown: free });
    // It may never have gone out, and then no node ever says so. It stays reserved and followed: one tap can't ask.
    const { coin, toast } = pending.job;
    showToast(notTraded("sell", coin.symbol, "Nothing was sent. Your last sale may still go through. Open the coin to check it."), { tone: "neutral", id: toast, href: coinPagePath(coin.coin_type), link: `Open ${coin.symbol}`, onShown: free });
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

  return {
    bindOwner, bindReplan, reconcile, reserve, busy, endPress, spent, recheckPendingSale, onSettled, manySale, setManySale, onManySold,
    isOwner: (owner: string) => surfaces.current.size > 0 && [...surfaces.current].every(surface => surface.owner === owner),
    pendingSale: (key: string) => pendingSales.current.get(key),
  };
}

export const Sales = createContext<ReturnType<typeof useSaleQueue> | null>(null);

export function usePortfolioSales() {
  const queue = useContext(Sales);
  if (!queue) throw new Error("ShellPortfolioProvider must surround the trading surface.");
  return queue;
}
