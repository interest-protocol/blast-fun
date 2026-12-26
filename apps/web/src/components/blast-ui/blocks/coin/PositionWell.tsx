import clsx from "clsx";
import type { ReactNode } from "react";

import { IntentLink } from "../../NavigationLink.tsx";
import type { OpeningCoin } from "../../opening-coin.ts";
import styles from "./ThesisPost.module.css";

export type ThesisStat = Readonly<{
  label: string;
  /** Null keeps the column, empty, so the other figures stay in their columns. */
  value: ReactNode | null;
  /** Green or red only for a gain or a loss; anything else stays ink. */
  tone?: "up" | "down" | "flat";
}>;

export type ThesisPosition = Readonly<{
  /** The well's left side: what backs the thesis (a coin, a holding, a disclosed wallet). */
  title: ReactNode;
  sub?: ReactNode;
  mark?: ReactNode;
  /** At most three figures, right-aligned in columns of one width so rows line up. */
  stats: readonly ThesisStat[];
}>;

/**
 * A thesis's well: what the position or coin is on the left, up to three figures in columns of one
 * width on the right, so the figures of every thesis line up. `href` makes the whole well the coin's
 * link (its `label` speaks the figures) and `destinationCoin` its loading picture; `foot` spans the well under them (a curve bar). `compact`
 * narrows the figure columns for a feed, where a phone keeps the figures beside the coin.
 */
export function PositionWell({ position, href, destinationCoin, label, foot, compact }: Readonly<{
  position: ThesisPosition;
  href?: string;
  destinationCoin?: OpeningCoin;
  label?: string;
  foot?: ReactNode;
  compact?: boolean;
}>) {
  const className = clsx(styles.well, compact && styles.compact);
  const body = (
    <>
      <span className={styles.row} data-stats={Math.min(position.stats.length, 3)}>
        <span className={styles.lead}>
          {position.mark ? <span className={styles.mark}>{position.mark}</span> : null}
          <span className={styles.leadText}>
            <b>{position.title}</b>
            {position.sub ? <small>{position.sub}</small> : null}
          </span>
        </span>
        {position.stats.slice(0, 3).map((stat) => stat.value === null ? <span key={stat.label} className={styles.stat} /> : (
          <span key={stat.label} className={styles.stat}>
            <small>{stat.label}</small>
            <b className={clsx("num", stat.tone && stat.tone !== "flat" && styles[stat.tone])}>{stat.value}</b>
          </span>
        ))}
      </span>
      {foot}
    </>
  );
  const footed = foot ? "" : undefined;
  return href ? <IntentLink aria-label={label} className={clsx(className, styles.link)} data-foot={footed} destinationCoin={destinationCoin} href={href}>{body}</IntentLink>
    : <div className={className} data-foot={footed}>{body}</div>;
}
