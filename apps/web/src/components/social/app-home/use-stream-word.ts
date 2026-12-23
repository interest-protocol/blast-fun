"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { FIRST_JOIN_MS, type PriceStatus } from "#web/components/blast-ui/service-status.ts";
import type { StreamHealth } from "./app-home-live";

// Reconcile even a brief outage. A normal first join, swipe or scroll
// changes subscriptions without invalidating the HTTP board.
function useRecoveryRead(source: string, health: StreamHealth, ready: boolean, delayed: boolean, refetch: () => void) {
  const activeSource = useRef("");
  const hasJoined = useRef(false);
  const interrupted = useRef(false);
  const onBack = useEffectEvent(refetch);
  useEffect(() => {
    // Only losing the immediately preceding subscription counts as a drop.
    // A quick swipe away and back can rejoin before the other lane is ready.
    const lostSource = !ready && activeSource.current === source;
    activeSource.current = ready ? source : "";
    if (!source) {
      hasJoined.current = false;
      interrupted.current = false;
    } else if (!ready) {
      if (health !== "live" || lostSource || (delayed && !hasJoined.current)) interrupted.current = true;
    } else {
      hasJoined.current = true;
      if (interrupted.current) onBack();
      interrupted.current = false;
    }
  }, [source, health, ready, delayed]);
}

/** Brief initial joins are silent. Recovery requires published data, not just an open socket. */
type StreamWord = "Reconnecting" | "Syncing" | "Live" | null;

export function homePriceStatus(source: string, ready: boolean, retained: boolean, limited: boolean, word: StreamWord): PriceStatus | undefined {
  if (retained) return "Last available";
  if (!source) return undefined;
  if (limited) return "Partial";
  if (word === "Live") return "Recovered";
  return word ?? (ready ? "Live" : "Connecting");
}

/** A page opening its stream is starting, not late: until it joins, its publisher turns out stopped, or its time is up. */
function useStarting(phase: "off" | "joining" | "ready", health: StreamHealth): boolean {
  const [starting, setStarting] = useState(true);
  if (starting && (phase === "ready" || health === "stale")) setStarting(false);
  const waiting = starting && phase === "joining";
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setStarting(false), FIRST_JOIN_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  return starting;
}

export function useStreamWord(source: string, health: StreamHealth, ready: boolean, refetch: () => void): StreamWord {
  const enabled = source !== "";
  const phase = !enabled ? "off" : ready ? "ready" : "joining";
  const [seen, setSeen] = useState(phase);
  const [notice, setNotice] = useState<StreamWord>(null);
  const starting = useStarting(phase, health);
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
  if (starting || notice !== "Syncing") return null;
  return health === "down" ? "Reconnecting" : "Syncing";
}
