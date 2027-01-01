"use client";

import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { useCallback, useEffect, useRef, useState } from "react";

import type { LaunchpadChain } from "../transaction/preflight";
import { isNewerCurve, readCurve, type CurveRead } from "./curve-read";

type OkRead = Extract<CurveRead, { status: "ok" }>;
type Shown = Readonly<{ curve: CurveRead | Readonly<{ status: "reading" }>; generation: number; known: OkRead | null }>;

/** What the panel opens on: a curve already read, or none yet. */
function opening(initial: CurveRead | undefined): Shown {
  return { curve: initial ?? { status: "reading" }, generation: 0, known: initial?.status === "ok" ? initial : null };
}

/** The reads after a full one. A node can be behind the one that answered the last, so an older answer never replaces a newer one. */
function afterRead(read: CurveRead, generation: number, last: OkRead | null): Shown {
  if (read.status !== "ok") return { curve: read, generation, known: last };
  const latest = last && isNewerCurve(last, read) ? last : read;
  return { curve: latest, generation, known: latest };
}

/**
 * The launch's curve, read fresh from the node on every refresh, and in place in between (`useLiveCurve`).
 * `launch` is the coin as last read: a later read that fails says nothing new about which coins to count.
 */
export function useCurveReads({ chain, deployment, launchId, initial, refreshes, wallet }: Readonly<{
  chain: LaunchpadChain; deployment: BlastDeployment; launchId: string; initial?: CurveRead; refreshes: number; wallet: string;
}>) {
  const [{ curve, generation, known }, setRead] = useState(() => opening(initial));
  const curveRef = useRef(curve);
  const answeredAt = useRef(initial?.status === "ok" ? initial.curve.observation.observedAtMs : Number.NEGATIVE_INFINITY);
  /** When a re-read last failed, until one is answered. Kept here, so a panel that closes and opens still lets the node rest. */
  const failedAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    if (curve.status === "ok") curveRef.current = curve;
  }, [curve]);
  useEffect(() => {
    let current = true;
    const at = Date.now();
    void readCurve(chain.client, deployment, launchId, at).then((read) => {
      if (!current) return;
      if (read.status === "ok") answeredAt.current = at;
      setRead((last) => afterRead(read, refreshes, last.known));
    });
    return () => {
      current = false;
    };
  }, [chain, deployment, launchId, refreshes, wallet]);
  const rereadCurve = useCallback(async (signal: AbortSignal, wanted: () => boolean) => {
    const at = Date.now();
    const read = await readCurve(chain.client, deployment, launchId, at, signal);
    if (!wanted()) return;
    if (read.status !== "ok") {
      failedAt.current = Date.now();
      return;
    }
    failedAt.current = Number.NEGATIVE_INFINITY;
    answeredAt.current = at;
    setRead((last) => isNewerCurve(read, last.curve) ? { ...last, curve: read, known: read } : last);
  }, [chain, deployment, launchId]);
  const curveReadAt = useCallback(() => answeredAt.current, []);
  const curveFailedAt = useCallback(() => failedAt.current, []);
  return { curve, curveGeneration: generation, curveRef, launch: known?.curve.launch ?? null, rereadCurve, curveReadAt, curveFailedAt };
}
