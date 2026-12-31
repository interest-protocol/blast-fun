"use client";

import clsx from "clsx";
import { useId, type ReactNode } from "react";

import { BoardAction } from "../../kit/BoardAction.tsx";
import { VerifiedMark } from "../../kit/Tag.tsx";
import { RocketIcon } from "../../Icons.tsx";
import { PositionWell, type ThesisPosition } from "./PositionWell.tsx";
import fadeCard from "../../FadeCard.module.css";
import styles from "./ThesisPost.module.css";

export type { ThesisPosition, ThesisStat } from "./PositionWell.tsx";

/** What the author did, in a few words: a buy green, a sell red, anything else ink. */
export type ThesisAction = Readonly<{
  text: ReactNode;
  tone?: "up" | "down" | "";
  /** A short figure after the words ("3.2×" since the thesis). */
  badge?: ReactNode;
  /** The badge's colour: green a gain, red a loss, ink when unknown. */
  badgeTone?: "up" | "down";
}>;

export type ThesisObserver = (node: HTMLElement | null) => void | (() => void);

/** Opens the thesis in place: the action and words become the row's press target. */
export type ThesisOpen = Readonly<{
  open: boolean;
  onOpen: () => void;
  /** Home's two frames press with their own board surfaces. */
  frame: "desktop" | "phone";
}>;

/**
 * The one thesis, everywhere it appears: Home, a coin, a profile, its own page. Read in order:
 * who and when; what they did and what they say; the coin or position that backs it, in a well
 * whose figures sit in fixed columns so every thesis lines up; then the evidence, the actions and
 * the buy on the last line. Rows are flat and part on a hairline inside `ThesisList`; on its own a
 * thesis is the kit's card. Text is text: line breaks kept, never markup or links.
 */
export function ThesisPost({
  avatar, author, verified, role, time, tags, end, stamp,
  action, body, words, press, extra, position, well,
  lead, actions, buy, rockets, aside, after,
  focusable, fresh, rowId, observe, coin, oneLine,
}: Readonly<{
  avatar: ReactNode;
  author: ReactNode;
  verified?: boolean;
  /** Who the author is to the coin ("Dev"), beside the name: it can come later and moves nothing. */
  role?: string;
  time?: ReactNode;
  /** Short badges after the name (stance, creator); each is a word, never colour alone. */
  tags?: ReactNode;
  /** The header's right side (Follow, the menu). */
  end?: ReactNode;
  /** The position the thesis was posted from (`PositionStamp`), on the header's right edge; the time drops under the name. */
  stamp?: ReactNode;
  action?: ThesisAction | null;
  /** The author's words; optional, as a trade can stand without them. */
  body?: string | null;
  /** `lead`: the words are the thesis, at the size a trade's action has. */
  words?: "lead";
  press?: ThesisOpen;
  /** Secondary facts between the words and the well (evidence, a composer). */
  extra?: ReactNode;
  position?: ThesisPosition | null;
  /** A ready well (Home's live coin well) in place of `position`. */
  well?: ReactNode;
  /** The last line's left side: what the trades say, or who came through. */
  lead?: ReactNode;
  /** Reply, rocket and share. */
  actions?: ReactNode;
  /** The one-tap buy or the call to action, its edge on the well's. */
  buy?: ReactNode;
  /** A read-only rocket count, when the list has no rocket control; none at zero, as on Home. */
  rockets?: number | null;
  /** Small words on the last line's right (a revision time). */
  aside?: ReactNode;
  /** Under the thesis (its replies). */
  after?: ReactNode;
  /** Lets a list move focus to the thesis after paging. */
  focusable?: boolean;
  /** Arrived with the new-theses pill: fades in once. */
  fresh?: boolean;
  /** The list's row key, for scroll restoring and opening from the rail. */
  rowId?: string;
  /** Tells the list whether this one is on screen (`useRowsInView`), by `rowId`. */
  observe?: ThesisObserver;
  /** The coin's ticker, for tests and analytics. */
  coin?: string;
  /** In a wide list the time stands beside the name, not under it. */
  oneLine?: boolean;
}>) {
  const heading = useId();
  return (
    <article aria-labelledby={heading} className={clsx("hp hpp", styles.post, fresh && "k-new", press?.open && "hp-x", stamp && styles.stampedRow, oneLine && styles.oneLine, words && styles.leadWords)}
      ref={observe} data-stat={observe && rowId} data-list-row={rowId} data-pid={rowId} data-t={coin} tabIndex={focusable ? -1 : undefined}>
      <div className={clsx("hp-av", styles.avatar)}>{avatar}</div>
      <div className={clsx("hp-main", styles.main)}>
        <ThesisHead author={author} end={end} heading={heading} role={role} stamp={stamp} tags={tags} time={time} verified={verified} />
        <ThesisWords action={action} body={body} press={press} />
        {extra}
        {well || position ? <div className={styles.wellSlot}>{well ?? (position ? <PositionWell position={position} /> : null)}</div> : null}
        <ThesisTail actions={actions} aside={aside} buy={buy} lead={lead} rockets={rockets} />
        {after}
      </div>
    </article>
  );
}

/** Who and when: the name, the check, the time; then the tags and the header's right side. Beside a stamp the tags go after the time. */
function ThesisHead({ author, verified, role, time, tags, end, stamp, heading }: Readonly<{
  author: ReactNode; verified?: boolean; role?: string; time?: ReactNode; tags?: ReactNode; end?: ReactNode; stamp?: ReactNode; heading: string;
}>) {
  return (
    <div className={clsx(styles.top, stamp && styles.stamped)}>
      <h3 className={styles.who} id={heading}>
        <span className={styles.name}>{author}</span>
        {verified || role ? <span className={styles.marks}>{verified ? <VerifiedMark size="s" tip /> : null}{role ? <ThesisTag>{role}</ThesisTag> : null}</span> : null}
        {time ? <><span className="sr-only">, </span><span className={styles.time}>{time}{stamp ? tags : null}</span></> : null}
      </h3>
      {stamp ? null : tags}
      {end ? <span className={styles.end}>{end}</span> : null}
      {stamp}
    </div>
  );
}

/** The last line: the evidence (or a read-only rocket count) left; the actions and the buy right. */
function ThesisTail({ lead, rockets, actions, aside, buy }: Readonly<{
  lead?: ReactNode; rockets?: number | null; actions?: ReactNode; aside?: ReactNode; buy?: ReactNode;
}>) {
  const left = lead ?? (!rockets ? null : (
    <span className={styles.rockets}>
      <RocketIcon className={styles.icon} />
      <span className="num">{rockets}</span>
      <span className="sr-only">{rockets === 1 ? " rocket" : " rockets"}</span>
    </span>
  ));
  const right = actions || buy || aside ? (
    <div className={styles.footer}>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
      {aside ? <span className={styles.aside}>{aside}</span> : null}
      {buy}
    </div>
  ) : null;
  if (!left && !right) return null;
  return <div className={styles.tail}>{left}{right}</div>;
}

/** What they did, then what they say: three lines in a feed until the thesis is open. */
function ThesisWords({ action, body, press }: Readonly<{ action?: ThesisAction | null; body?: string | null; press?: ThesisOpen }>) {
  if (!action && !body) return null;
  const words = (
    <>
      {action ? (
        <span className={clsx(styles.action, "num")} data-k={action.tone ?? ""}>
          {action.text}
          {action.badge ? <span className={styles.badge} data-k={action.badgeTone}>{action.badge}</span> : null}
        </span>
      ) : null}
      {body ? <span className={clsx(styles.body, press && styles.clamp)}>{body}</span> : null}
    </>
  );
  if (!press) return <div className={styles.words}>{words}</div>;
  return (
    <BoardAction surface={press.frame === "desktop" ? "postOpen" : "phonePostOpen"} className={styles.words} aria-expanded={press.open} onClick={press.onOpen}>
      {words}
    </BoardAction>
  );
}

/** A small word badge beside the author (`Bullish`, `Creator`). `tone` tints the word, never alone. */
export function ThesisTag({ tone, children }: Readonly<{ tone?: "up" | "down"; children: ReactNode }>) {
  return <span className={clsx(styles.tag, tone && styles[tone])}>{children}</span>;
}

/** Theses in a list: one matte surface, rows parted by hairlines, as on Home. */
export function ThesisList({ label, children }: Readonly<{ label?: string; children: ReactNode }>) {
  return <ol className={clsx("hp-list", styles.list, fadeCard.surface)} aria-label={label}>{children}</ol>;
}
