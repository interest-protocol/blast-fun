"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { StreamHealth } from "./app-home-live";

// Reconcile even a brief outage. A normal first join, swipe or scroll
// changes subscriptions without invalidating the HTTP board.
function useRecoveryRead(source: string, health: StreamHealth, ready: boolean, delayed: boolean, refetch: () => void) {
  const lastReady = useRef("");
  const interrupted = useRef(false);
  const onBack = useEffectEvent(refetch);
  useEffect(() => {
    if (!source) {
      lastReady.current = "";
      interrupted.current = false;
    } else if (!ready) {
      if (health !== "live" || lastReady.current === source || (delayed && !lastReady.current)) interrupted.current = true;
    } else {
      lastReady.current = source;
      if (interrupted.current) onBack();
      interrupted.current = false;
    }
  }, [source, health, ready, delayed]);
}

/** Brief initial joins are silent. Recovery requires published data, not just an open socket. */
export type StreamWord = "Reconnecting" | "Syncing" | "Live" | null;
export function useStreamWord(source: string, health: StreamHealth, ready: boolean, refetch: () => void): StreamWord {
  const enabled = source !== "";
  const phase = !enabled ? "off" : ready ? "ready" : "joining";
  const [seen, setSeen] = useState(phase);
  const [notice, setNotice] = useState<StreamWord>(null);
  if (phase !== seen) {
    setSeen(phase);
    setNotice(phase === "ready" && notice === "Syncing" ? "Live" : null);
  }
  useRecoveryRead(source, health, ready, notice === "Syncing", refetch);
  useEffect(() => {
    if (phase === "joining" && !notice) {
      const timer = window.setTimeout(() => setNotice("Syncing"), 1_500);
      return () => window.clearTimeout(timer);
    }
    if (notice !== "Live") return;
    const timer = window.setTimeout(() => setNotice(null), 2_000);
    return () => window.clearTimeout(timer);
  }, [phase, notice]);
  if (!enabled || !notice) return null;
  if (ready) return notice === "Live" ? "Live" : null;
  return notice === "Syncing" ? (health === "down" ? "Reconnecting" : "Syncing") : null;
}
