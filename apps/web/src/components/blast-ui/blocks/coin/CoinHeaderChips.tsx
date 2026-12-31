import type { ReactNode } from "react";

import { ago } from "@blast/core/lib/format.ts";
import { DateStamp } from "../../DateStamp.tsx";
import { DexIdentity } from "../../DexIdentity.tsx";
import { AgeIcon } from "../../Icons.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./bonding-coin.module.css";

/**
 * The coin header's line under the name: how old the coin is, where it trades, its checks (`children`, a `CheckVerdict`
 * in the header) and then its links. One line at every width; a phone scrolls it sideways.
 */
export function CoinHeaderChips({ launchedMs, now, stage, venue, graduated = false, links, children }: Readonly<{
  /** Undefined while it is read, null when nobody knows it. */
  launchedMs: number | null | undefined;
  /** The page's clock; 0 or null before it starts. */
  now: number | null;
  /** A stage worth a word: one still bonding says nothing, and one that graduated shows its venue. */
  stage?: string | null;
  venue?: string | null;
  /** It came to its venue from a Blast launch, which is read out with the venue's name. */
  graduated?: boolean;
  links?: ReactNode;
  children?: ReactNode;
}>) {
  const waiting = launchedMs === undefined || (launchedMs !== null && !now);
  return <>
    {launchedMs !== null && <span className={styles.headerChip} data-chip="age">
      <AgeIcon />{waiting ? <SkeletonText>00d</SkeletonText> : <DateStamp at={launchedMs} label="launch time" displayText={ago(launchedMs!, now!)} triggerLabel={`Launched ${ago(launchedMs!, now!)} ago`} />}
    </span>}
    {stage && <span className={styles.headerChip} data-chip="stage">{stage}</span>}
    {venue && <span className={styles.headerChip} data-chip="venue">{graduated && <span className="sr-only">Graduated to </span>}<DexIdentity venue={venue} size={16} /></span>}
    {children}
    {links}
  </>;
}
