"use client";

import type { ReactNode } from "react";

import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { useDevProfile } from "../bonding/use-dev-profile.ts";
import { LiveTheses } from "./LiveTheses.tsx";
import { ThesesUnavailable, type OlderPlace } from "./ThesisPages.tsx";
import { ThesisWriter } from "./ThesisWriter.tsx";
import { useThesisFeed } from "./use-theses.ts";
import styles from "./theses.module.css";

/**
 * A trading coin's theses: the box, what people wrote on the coin newest first, then the older theses, written on
 * trades. When the list can't be read the older ones stand alone; with none of those either, it says so beside Retry.
 */
export function TradingCoinTheses({ coinType, symbol, dev = null, hasOlder, older }: Readonly<{
  coinType: string;
  symbol: string;
  /** The coin's dev wallet: what the person behind it writes says so. */
  dev?: string | null;
  /** There are older theses, or there may be. */
  hasOlder: boolean;
  /** The older theses as the whole tab, or under the box; `after` theses, only their own rows show. */
  older: (under?: OlderPlace) => ReactNode;
}>) {
  const { read, theses } = useThesisFeed("new", { coin: coinType });
  const author = useDevProfile(dev);
  if (!theses) {
    if (!hasFailed(read)) return <SkeletonRows count={3} label="Loading theses" />;
    return hasOlder ? older() : <ThesesUnavailable read={read} />;
  }
  return <>
    <ThesisWriter coinType={coinType} symbol={symbol} />
    {theses.length > 0 ? <LiveTheses devCallsign={author?.callsign} read={read} theses={theses} /> : null}
    {theses.length > 0 ? <div className={styles.after}>{older({ after: true })}</div> : older({ after: false })}
  </>;
}
