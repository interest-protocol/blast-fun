"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PnlReplay as ReplayRead } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { cardReplay, replayScope } from "#web/components/blast-ui/blocks/profile/card-replay.ts";
import type { PnlReplay } from "#web/components/blast-ui/blocks/profile/pnl-replay.ts";
import { useSocialViewer } from "../SignInGate";
import { fetchPnlReplay, fetchPublicPnlReplay } from "./pnl-client.ts";

type Answer = Readonly<{ card: PnlCard; body: ReplayRead | null }>;

/**
 * The card's replay: undefined until its read answers, and null when the still card stands in: there is nothing to
 * draw, or the read `failed`. `retry` asks again, and what stands there stays until the answer. A `visitor` reads
 * what anyone may.
 */
export function usePnlReplay(card: PnlCard, visitor: boolean): Readonly<{ replay: PnlReplay | null | undefined; failed: boolean; retry: () => Promise<void> }> {
  const { getAccessToken } = useSocialViewer();
  const [nowMs] = useState(() => Date.now());
  const [answer, setAnswer] = useState<Answer | null>(null);
  /** Ends when the sheet closes or shows another card, and every read of this card with it. */
  const shown = useRef<AbortSignal | null>(null);
  const ask = useCallback(async (signal: AbortSignal) => {
    const scope = replayScope(card);
    const result = await (visitor ? fetchPublicPnlReplay(card.callsign, scope, signal)
      : fetchPnlReplay({ getAccessToken: getAccessToken ?? (async () => null), signal }, scope)).catch(() => null);
    return { card, body: result?.status === "ok" ? result.body : null };
  }, [card, getAccessToken, visitor]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    shown.current = signal;
    void ask(signal).then(next => { if (!signal.aborted) setAnswer(next); });
    return () => controller.abort();
  }, [ask]);
  async function retry() {
    const signal = shown.current!;
    const next = await ask(signal);
    if (!signal.aborted) setAnswer(next);
  }
  const body = answer?.card === card ? answer.body : undefined;
  const replay = useMemo(() => body && cardReplay(card, body, nowMs), [card, body, nowMs]);
  return { replay, failed: body === null, retry };
}
