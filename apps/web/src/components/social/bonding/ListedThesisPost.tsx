"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ago } from "@blast/core/web/format.ts";
import type { SocialWhyCreated } from "@blast/core/web/contracts/whys.ts";
import { WHY_WINDOW_MS } from "@blast/core/modules/social/whys/validate.ts";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { fetchMyChartTrades } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSignInGate, useSocialViewer } from "../SignInGate";
import { WhyComposer } from "../post/WhyComposer";
import styles from "./ListedThesisPost.module.css";

const signedOut = async () => null;

/**
 * A listed coin's thesis post box. A thesis here is a why on the viewer's own
 * buy or sell of the coin inside its 24 hours (the whys route's rule), so the
 * box opens on their latest such trade; without one it says how to get one.
 */
export function ListedThesisPost({ coinType, symbol, onPosted }: Readonly<{ coinType: string; symbol: string; onPosted: () => void }>) {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const [posted, setPosted] = useState<SocialWhyCreated | null>(null);
  const active = viewer.signedIn && !viewer.sessionPending && !viewer.signingOut;
  const mine = useQuery({
    queryKey: [...queryKeys.me.all, "listed-thesis-trade", viewer.sessionIdentity ?? null, coinType],
    queryFn: ({ signal }) => {
      const now = Date.now();
      return fetchMyChartTrades(viewer.getAccessToken ?? signedOut, coinType, now - WHY_WINDOW_MS, now, signal);
    },
    enabled: active,
    staleTime: 30_000,
  }, useAppQueryClient());

  if (gate.sessionPending || viewer.signingOut) return null;
  if (!active) {
    return <div className={styles.row}>
      <KitButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false}>Sign in to post a thesis</KitButtonLink>
    </div>;
  }
  if (posted) return <p className={styles.row}><span className={styles.label}>Your thesis</span> {posted.text}</p>;
  if (mine.isPending || mine.isError) return null;
  // Newest first, judged at the read's time (the read spans the window, so only its edge can differ).
  const now = mine.dataUpdatedAt;
  const trade = mine.data.coin_type === coinType
    ? mine.data.trades.find(row => now <= row.timestamp_ms + WHY_WINDOW_MS) : undefined;
  if (!trade) {
    return <p className={styles.row}>
      <span className={styles.note}>Buy or sell {symbol} to post a thesis. You can add one up to 24 hours after a trade.</span>
    </p>;
  }
  const side = trade.side === "buy" ? "buy" : "sell";
  return <div className={styles.row}>
    <span className={styles.label}>Your {side} · {ago(trade.timestamp_ms, now)} ago</span>
    <WhyComposer key={trade.entry_id} entryId={trade.entry_id} kind={`trade_${side}`} opener="Post a thesis"
      onPosted={(created) => { setPosted(created); onPosted(); }} />
  </div>;
}
