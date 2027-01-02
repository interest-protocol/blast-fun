import type { ReactNode } from "react";

import { ago, NO_VALUE } from "@blast/core/lib/format.ts";
import { DateStamp } from "../../DateStamp.tsx";
import { DexIdentity } from "../../DexIdentity.tsx";
import { AgeIcon } from "../../Icons.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./bonding-coin.module.css";

function Age({ at, now }: Readonly<{ at: number | null | undefined; now: number | null }>) {
  if (at === null) return <span><span className="sr-only">Launch time not known</span><span aria-hidden="true">{NO_VALUE}</span></span>;
  if (at === undefined || !now) return <SkeletonText>00d</SkeletonText>;
  return <DateStamp at={at} label="launch time" displayText={ago(at, now)} triggerLabel={`Launched ${ago(at, now)} ago`} />;
}

/**
 * The coin header's line under the name: how old the coin is, where it trades, its checks (`children`, a `CheckVerdict`
 * in the header) and then its links. One line at every width; a phone scrolls it sideways.
 */
export function CoinHeaderChips({ launchedMs, ageless = false, now, stage, venue, graduated = false, links, children }: Readonly<{
  /** Undefined while it is read. Null when nobody knows it: a dash holds its place, so the links after it stay where they are. */
  launchedMs: number | null | undefined;
  /** A coin that was never launched, such as SUI, has no age. */
  ageless?: boolean;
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
  return <>
    {!ageless && <span className={styles.headerChip} data-chip="age"><AgeIcon /><Age at={launchedMs} now={now} /></span>}
    {stage && <span className={styles.headerChip} data-chip="stage">{stage}</span>}
    {venue && <span className={styles.headerChip} data-chip="venue">{graduated && <span className="sr-only">Graduated to </span>}<DexIdentity venue={venue} size={16} /></span>}
    {children}
    {links}
  </>;
}
