"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useQuery } from "@tanstack/react-query";

import {
  socialPortfolioHistoryPath,
  socialPortfolioHistorySchema,
  type PortfolioHistory,
  type PortfolioHistoryRange,
} from "@blast/core/web/contracts/portfolio.ts";
import { signPct, usd } from "@blast/core/web/format.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { trendFrom, type PortfolioTrendView } from "#web/components/social/profile/portfolio-trend.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import type { AccessTokenSource } from "#web/components/social/social-fetch.ts";

import { lazy, Suspense, useState } from "react";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

type ValueRead =
  | { status: "loading" }
  | { status: "ready"; trend: PortfolioTrendView | null; first: number | null; last: number | null }
  | { status: "error"; retry: () => void };

function portfolioHistoryQuery(getAccessToken: AccessTokenSource, range: PortfolioHistoryRange, scope: string) {
  return {
    queryKey: [...queryKeys.me.portfolioHistory(range), scope],
    queryFn: async ({ signal }: Readonly<{ signal: AbortSignal }>) => unwrapApiResult(
      await callSocialApi({ getAccessToken, signal }, socialPortfolioHistoryPath(range), { method: "GET" }, socialPortfolioHistorySchema),
    ),
    staleTime: 5 * 60_000,
  };
}

/** A range's read as the hero draws it: its line (two points or more), and its first and last values for the change. */
function historyRead(data: PortfolioHistory | undefined, failed: boolean, retry: () => void): ValueRead {
  if (data) {
    const values = data.points.map((point) => Number(point.value_usd));
    return { status: "ready", trend: trendFrom(data), first: values[0] ?? null, last: values[values.length - 1] ?? null };
  }
  return failed ? { status: "error", retry } : { status: "loading" };
}

function rangeChange(read: ValueRead | undefined, hidden: boolean): Readonly<{ text: string; tone: "up" | "down" | null }> | null {
  if (!read || read.status !== "ready" || !read.trend || read.first === null || read.last === null) return null;
  if (hidden) return { text: "Hidden", tone: null };
  const delta = read.last - read.first;
  const up = delta >= 0;
  const pct = read.trend.changeBps === null ? null : Math.abs(Number(read.trend.changeBps)) / 100;
  return { text: `${up ? "+" : "−"}${usd(Math.abs(delta), 2)}${pct === null ? "" : ` (${signPct(pct).replace(/^\+/, "")})`}`, tone: up ? "up" : "down" };
}

const PERIODS = [{ value: "1w", label: "1W" }, { value: "1m", label: "1M" }, { value: "all", label: "All" }] as const;
const TrendPlot = lazy(() => import("#web/components/social/profile/TrendPlot.tsx"));

export default function ValueHistory({ scope, token }: Readonly<{ scope: string; token: AccessTokenSource }>) {
  const [range, setRange] = useState<PortfolioHistoryRange>("1w");
  const query = useQuery(portfolioHistoryQuery(token, range, scope), useAppQueryClient());
  const read = historyRead(query.data, query.isError, () => void query.refetch());
  const change = rangeChange(read, false);
  return <section aria-label="Portfolio value history">
    <div className={styles.profilePair}>
      <b>Linked wallets · Value history</b>
      <Seg className={toolbar.control} aria-label="Value history range" items={PERIODS} size="lg" fit value={range} onValueChange={setRange} />
    </div>
    <div className={styles.profilePair}>Daily balances include transfers and rewards.</div>
    {read.status === "loading" ? <PendingPanel label="Reading daily balances" /> : null}
    {read.status === "error" ? <ClaimsLoadError message={publicErrorMessage(query.error)} title="Value history unavailable" retry={read.retry} /> : null}
    {read.status === "ready" && !read.trend ? <div className={styles.profilePair}>This range needs two priced days.</div> : null}
    {read.status === "ready" && read.trend ? <>
      <div className={styles.profilePair}>{change?.text} <span>{usd(read.first!, 2)} → {usd(read.last!, 2)}</span></div>
      <div className={styles.balancePlot}><Suspense fallback={<PendingPanel label="Drawing value history" />}><TrendPlot trend={read.trend} /></Suspense></div>
    </> : null}
  </section>;
}
