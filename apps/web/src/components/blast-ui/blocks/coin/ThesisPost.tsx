import clsx from "clsx";
import Link from "next/link";
import { useId, type ReactNode } from "react";

import { RocketIcon } from "../home/posts/post-icons.tsx";
import styles from "./ThesisPost.module.css";

export type ThesisStat = Readonly<{
  label: string;
  /** Null keeps the column, empty, so the other figures stay in their columns. */
  value: ReactNode | null;
  /** Green or red only for a gain or a loss; anything else stays ink. */
  tone?: "up" | "down" | "flat";
}>;

export type ThesisPosition = Readonly<{
  /** The well's left side: what backs the thesis (a holding, a disclosed wallet). */
  title: ReactNode;
  sub?: ReactNode;
  mark?: ReactNode;
  /** At most three figures, right-aligned in columns of one width so rows line up. */
  stats: readonly ThesisStat[];
}>;

/**
 * One thesis in a coin's feed: who and when, the author's words, then the
 * position well that backs them, and the rockets. Rows are flat and divided
 * by a hairline, so a list reads top to bottom like Home's posts. Text is
 * text: line breaks kept, never markup or links.
 */
export function ThesisPost({
  avatar,
  author,
  time,
  tags,
  body,
  extra,
  position,
  rockets,
  aside,
  focusable,
}: Readonly<{
  avatar: ReactNode;
  author: ReactNode;
  time?: ReactNode;
  /** Short badges after the name (stance, creator); each is a word, never colour alone. */
  tags?: ReactNode;
  body: string;
  /** Secondary facts between the words and the well (evidence, a disclosure). */
  extra?: ReactNode;
  position?: ThesisPosition | null;
  /** The post's rockets; null or undefined leaves the footer's left side empty. */
  rockets?: number | null;
  /** The footer's right side. */
  aside?: ReactNode;
  /** Lets a list move focus to the post after paging. */
  focusable?: boolean;
}>) {
  const heading = useId();
  const footer = rockets != null || aside;
  return (
    <article className={styles.post} aria-labelledby={heading} tabIndex={focusable ? -1 : undefined}>
      <div className={styles.avatar}>{avatar}</div>
      <div className={styles.main}>
        <h3 className={styles.head} id={heading}>
          <span className={styles.author}>{author}</span>
          {time ? <><span className="sr-only">, </span><span className={styles.time}>{time}</span></> : null}
          {tags}
        </h3>
        <p className={styles.body}>{body}</p>
        {extra}
        {position ? <PositionWell position={position} /> : null}
        {footer ? (
          <footer className={styles.footer}>
            {rockets != null ? (
              <span className={styles.rockets}>
                <RocketIcon className={styles.icon} />
                <span className="num">{rockets}</span>
                <span className="sr-only">{rockets === 1 ? " rocket" : " rockets"}</span>
              </span>
            ) : <span />}
            {aside ? <span className={styles.aside}>{aside}</span> : null}
          </footer>
        ) : null}
      </div>
    </article>
  );
}

/**
 * The nested well: what the position or coin is on the left, up to three figures in columns of one
 * width on the right, so the figures of every row line up. `href` makes the whole well the coin's
 * link (its `label` speaks the figures); `foot` spans the well under them (a curve bar). `compact`
 * narrows the figure columns for a post feed, where a phone keeps the figures beside the coin.
 */
export function PositionWell({ position, href, label, foot, compact }: Readonly<{
  position: ThesisPosition;
  href?: string;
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
  return href ? <Link aria-label={label} className={clsx(className, styles.link)} href={href}>{body}</Link> : <div className={className}>{body}</div>;
}

/** A small word badge beside the author (`Bullish`, `Creator`). `tone` tints the word, never alone. */
export function ThesisTag({ tone, children }: Readonly<{ tone?: "up" | "down"; children: ReactNode }>) {
  return <span className={clsx(styles.tag, tone && styles[tone])}>{children}</span>;
}

/** The feed: one `ThesisPost` per item, parted by hairlines, in a container the well's narrow layout answers to. */
export function ThesisList({ label, children }: Readonly<{ label?: string; children: ReactNode }>) {
  return <ol className={styles.list} aria-label={label}>{children}</ol>;
}
