"use client";

import { useEffect, useRef, useState } from "react";
import type { RoutedTrades } from "@blast/core/web/contracts/routed-trades.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import { loadRouteHistory, reachedDate, ROUTE_PAGE_CAP } from "#web/components/social/profile/route-history.ts";

type Props = Readonly<{
  pages: readonly RoutedTrades[];
  busy: boolean;
  failed: boolean;
  start?: number | null;
  end?: number | null;
  next: () => Promise<readonly RoutedTrades[] | undefined>;
  cancel: () => void;
}>;
const DAY_MS = 86_400_000;

type LoadState = "idle" | "running" | Awaited<ReturnType<typeof loadRouteHistory>>;

function progress(status: LoadState, failed: boolean, count: number) {
  if (status === "running") return `Checking older swaps · Page ${count}`;
  if (failed || status === "failed") return "Couldn’t load older swaps. Your previous receipts are still here.";
  if (status === "paused") return "Paused · Loaded receipts kept";
  if (status === "limit") return `${ROUTE_PAGE_CAP} pages checked this run. More swaps available.`;
  return null;
}

function useBatch({ pages, busy, next, cancel }: Props, floor: number | null) {
  const active = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<LoadState>("idle");
  function pause() {
    active.current?.abort();
    active.current = null;
    setStatus("paused");
  }

  useEffect(() => {
    const interrupt = () => { if (active.current) pause(); };
    const hide = () => { if (document.hidden) interrupt(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("offline", interrupt);
    window.addEventListener("pagehide", interrupt);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("offline", interrupt);
      window.removeEventListener("pagehide", interrupt);
      active.current?.abort();
      active.current = null;
    };
  }, []);

  async function load() {
    if (active.current || busy || floor == null || document.hidden) return;
    const run = new AbortController();
    active.current = run;
    run.signal.addEventListener("abort", cancel, { once: true });
    setStatus("running");
    const result = await loadRouteHistory(pages, floor, run.signal, next).catch(() => "failed" as const);
    if (active.current === run) {
      active.current = null;
      setStatus(result);
    }
  }

  function step() {
    setStatus("idle");
    void next();
  }

  return { status, load, pause, step };
}

export function WalletRouteLoader(props: Props) {
  const { pages, start, end, busy, failed } = props;
  const floor = start ?? (end ? end - 30 * DAY_MS : null);
  const days = start && end ? Math.round((end - start) / DAY_MS) : 30;
  const canLoad = floor != null && !reachedDate(pages, floor);

  const { status, load, pause, step } = useBatch(props, floor);
  const running = status === "running";
  const label = status === "idle" ? "Load" : "Resume";
  return <>
    <div className={styles.routeActions}>
      {running ? <KitButton size="sm" onClick={pause}>Pause</KitButton> : <>
        {canLoad && <KitButton size="sm" disabled={busy} onClick={() => void load()}>{label} {days} days</KitButton>}
        <KitButton size="sm" variant="line" disabled={busy} onClick={step}>
          {failed ? "Retry older swaps" : busy ? "Checking…" : "Older swaps"}
        </KitButton>
      </>}
    </div>
    <div className={styles.note} role="status">{progress(status, failed, pages.length)}</div>
  </>;
}
