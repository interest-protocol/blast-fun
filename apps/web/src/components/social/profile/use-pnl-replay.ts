"use client";

import { useEffect, useMemo, useState } from "react";
import type { PnlReplay as ReplayRead } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { cardReplay, replayScope } from "#web/components/blast-ui/blocks/profile/card-replay.ts";
import type { PnlReplay } from "#web/components/blast-ui/blocks/profile/pnl-replay.ts";
import { useSocialViewer } from "../SignInGate";
import { fetchPnlReplay } from "./pnl-client.ts";

/**
 * The card's replay: undefined while its read is out, null when the still card stands in (a wallet card, an API
 * without the replay read, a failed read or nothing honest to draw).
 */
export function usePnlReplay(card: PnlCard): PnlReplay | null | undefined {
  const { getAccessToken } = useSocialViewer();
  const [nowMs] = useState(() => Date.now());
  const [read, setRead] = useState<{ card: PnlCard; body: ReplayRead | null } | null>(null);
  useEffect(() => {
    const scope = replayScope(card);
    if (!scope) return;
    const controller = new AbortController();
    fetchPnlReplay({ getAccessToken: getAccessToken ?? (async () => null), signal: controller.signal }, scope)
      .catch(() => null)
      .then(result => { if (!controller.signal.aborted) setRead({ card, body: result?.status === "ok" ? result.body : null }); });
    return () => controller.abort();
  }, [card, getAccessToken]);
  const loaded = !replayScope(card) || read?.card === card;
  const body = read?.card === card ? read.body : null;
  return useMemo(() => loaded ? cardReplay(card, body, nowMs) : undefined, [card, loaded, body, nowMs]);
}
