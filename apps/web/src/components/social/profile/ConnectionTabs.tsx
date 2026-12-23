"use client";

import { UnderlineLinks } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { connectionsPagePath, type ConnectionTab, type SocialConnectionCounts } from "@blast/core/web/contracts/connections.ts";
import styles from "./Connections.module.css";

export const CONNECTIONS = { followers: "Followers", following: "Following" } as const;
const MODES = ["followers", "following"] as const;

function countOf(tab: ConnectionTab, counts: SocialConnectionCounts | undefined, loading: boolean) {
  if (counts) return counts[tab].toLocaleString("en-US");
  return loading ? <><span className="sr">Count loading</span><SkeletonText>00</SkeletonText></> : undefined;
}

/**
 * Followers and Following are places (the shared `UnderlineLinks`). Hovering
 * or focusing a tab reads its first page ahead; a client navigation selects
 * it at once (the link prevented the browser's own navigation).
 */
export function ConnectionTabs({ callsign, tab, counts, countsLoading = false, prefetch, select }: Readonly<{
  callsign: string;
  tab: ConnectionTab;
  /** Absent while loading (a skeleton) or when private or failed (then no number at all). */
  counts?: SocialConnectionCounts;
  countsLoading?: boolean;
  prefetch?: (tab: ConnectionTab) => void;
  select?: (tab: ConnectionTab) => void;
}>) {
  return <UnderlineLinks className={styles.tabs} label="Profile connections" links={MODES.map(mode => ({
    href: connectionsPagePath(callsign, mode),
    current: tab === mode,
    onFocus: () => prefetch?.(mode),
    onMouseEnter: () => prefetch?.(mode),
    onNavigate: () => select?.(mode),
    label: CONNECTIONS[mode],
    count: countOf(mode, counts, countsLoading),
  }))} />;
}
