"use client";

import { useEffect, useMemo, useState } from "react";
import type { PnlReplay as ReplayRead } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { cardReplay, replayScope } from "#web/components/blast-ui/blocks/profile/card-replay.ts";
import type { PnlReplay } from "#web/components/blast-ui/blocks/profile/pnl-replay.ts";
import { useSocialViewer } from "../SignInGate";
import { fetchPnlReplay, fetchPublicPnlReplay } from "./pnl-client.ts";

type Answer = Readonly<{ card: PnlCard; attempt: number; body: ReplayRead | null }>;

/**
 * The card's replay: undefined until its read answers, and null when the still card stands in because there is
 * nothing to draw. `failed` says the read did not answer; `retry` asks again. A `visitor` reads what anyone may.
 */
export function usePnlReplay(card: PnlCard, visitor: boolean): Readonly<{ replay: PnlReplay | null | undefined; failed: boolean; retry: () => void }> {
  const { getAccessToken } = useSocialViewer();
  const [nowMs] = useState(() => Date.now());
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const scope = replayScope(card);
    (visitor ? fetchPublicPnlReplay(card.callsign, scope, signal) : fetchPnlReplay({ getAccessToken: getAccessToken ?? (async () => null), signal }, scope))
      .catch(() => null)
      .then(result => { if (!controller.signal.aborted) setAnswer({ card, attempt, body: result?.status === "ok" ? result.body : null }); });
    return () => controller.abort();
  }, [card, attempt, getAccessToken, visitor]);
  const current = answer?.card === card && answer.attempt === attempt ? answer : null;
  const body = current?.body;
  const replay = useMemo(() => body ? cardReplay(card, body, nowMs) : undefined, [card, body, nowMs]);
  return { replay, failed: current !== null && !body, retry: () => setAttempt(attempt + 1) };
}
