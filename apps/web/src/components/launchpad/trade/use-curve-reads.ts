"use client";

import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { LaunchpadChain } from "../transaction/preflight";
import { isNewerCurve, readCurve, type CurveRead, type PushedCurve } from "./curve-read";

type OkRead = Extract<CurveRead, { status: "ok" }>;
type Shown = Readonly<{ curve: CurveRead | Readonly<{ status: "reading" }>; generation: number; known: OkRead | null; pushed: Pushed | null }>;

/** A node can answer from before a trade for this long after the socket told of it: until then the reserves it left stand. */
export const PUSHED_SETTLE_MS = 3_000;

/** What the last live trade left, and when it came. */
type Pushed = Readonly<{ curve: PushedCurve; atMs: number }>;

/** What is shown: the node's answer, with the reserves of a live trade that still stands. A curve that no longer trades keeps its own. */
function withPushed(read: Shown["curve"], pushed: Pushed | null): Shown["curve"] {
  if (!pushed || read.status !== "ok" || read.curve.launch.lifecycle !== "Live" || read.curve.launch.objectId !== pushed.curve.launchId) return read;
  const { memeReserve, realQuoteReserve, pendingBurn } = pushed.curve;
  return { ...read, curve: { ...read.curve, launch: { ...read.curve.launch, memeReserve, realQuoteReserve, pendingBurn } } };
}

/** The live trade still shown after `read` answered: none once the node was asked late enough to have seen it. */
function standing(read: OkRead, pushed: Pushed | null): Pushed | null {
  return pushed && read.curve.observation.observedAtMs < pushed.atMs + PUSHED_SETTLE_MS ? pushed : null;
}

/** What the panel opens on: a curve already read, or none yet. */
function opening(initial: CurveRead | undefined): Shown {
  return { curve: initial ?? { status: "reading" }, generation: 0, known: initial?.status === "ok" ? initial : null, pushed: null };
}

/** The reads after a full one. A node can be behind the one that answered the last, so an older answer never replaces a newer one. */
function afterRead(read: CurveRead, generation: number, { known: last, pushed }: Shown): Shown {
  if (read.status !== "ok") return { curve: read, generation, known: last, pushed };
  const latest = last && isNewerCurve(last, read) ? last : read;
  return { curve: latest, generation, known: latest, pushed: standing(read, pushed) };
}

/**
 * The launch's curve, read fresh from the node on every refresh, and in place in between (`useLiveCurve`).
 * `launch` is the coin as last read: a later read that fails says nothing new about which coins to count.
 */
export function useCurveReads({ chain, deployment, launchId, initial, refreshes, wallet }: Readonly<{
  chain: LaunchpadChain; deployment: BlastDeployment; launchId: string; initial?: CurveRead; refreshes: number; wallet: string;
}>) {
  const [{ curve: read, generation, known, pushed }, setRead] = useState(() => opening(initial));
  const curve = useMemo(() => withPushed(read, pushed), [read, pushed]);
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
      setRead((last) => afterRead(read, refreshes, last));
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
    setRead((last) => {
      const pushed = standing(read, last.pushed);
      if (isNewerCurve(read, last.curve)) return { ...last, curve: read, known: read, pushed };
      return pushed === last.pushed ? last : { ...last, pushed };
    });
  }, [chain, deployment, launchId]);
  const pushCurve = useCallback((curve: PushedCurve) => {
    const atMs = Date.now();
    setRead((last) => last.curve.status === "ok" ? { ...last, pushed: { curve, atMs } } : last);
  }, []);
  const curveReadAt = useCallback(() => answeredAt.current, []);
  const curveFailedAt = useCallback(() => failedAt.current, []);
  return { curve, curveGeneration: generation, curveRef, launch: known?.curve.launch ?? null, rereadCurve, pushCurve, curveReadAt, curveFailedAt };
}
