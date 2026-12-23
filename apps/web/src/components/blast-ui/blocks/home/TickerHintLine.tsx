import clsx from "clsx";

import { kitSlots } from "../../kit/board-slots.ts";

import { Flame } from "../../kit/icons-coin.tsx";
import { Tile } from "../../kit/Tile.tsx";
import type { TickerHintKind, TickerHintView } from "./ticker-hint.ts";
import styles from "./TickerHintLine.module.css";

/** Bonding's ring, filled to the mark it crossed (`bps`), drawn like the rows' bonding ring. */
function Ring({ bps }: Readonly<{ bps: number }>) {
  return (
    <svg aria-hidden="true" className={styles.glyph} fill="none" strokeLinecap="round" viewBox="0 0 24 24">
      <circle className={styles.track} cx="12" cy="12" r="8" strokeWidth="3" />
      <circle cx="12" cy="12" pathLength="100" r="8" stroke="currentColor" strokeDasharray={`${Math.min(100, bps / 100)} 100`} strokeWidth="3" transform="rotate(-90 12 12)" />
    </svg>
  );
}

const LINE = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: 2.2 } as const;

/** Each event's own glyph: a ring for bonding, a sealed ring for bonded, a rocket, a flag, a bolt for a rush of buys, the HOT flame. */
function Glyph({ kind, tier }: Readonly<{ kind: TickerHintKind; tier: number }>) {
  switch (kind) {
    case "bonding": return <Ring bps={tier} />;
    case "volume": return <span className={styles.flame}><Flame /></span>;
    case "bonded": return (
      <svg aria-hidden="true" className={styles.glyph} viewBox="0 0 24 24" {...LINE}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="m8.4 12.3 2.4 2.4 4.8-5.2" />
      </svg>
    );
    case "launch": return (
      <svg aria-hidden="true" className={styles.glyph} viewBox="0 0 24 24" {...LINE}>
        <path d="M12 2.8c3.1 2.2 4.6 5.4 4.2 9.6L14.4 16H9.6l-1.8-3.6C7.4 8.2 8.9 5 12 2.8Z" />
        <circle cx="12" cy="9" r="1.6" />
        <path d="M10.2 19.4 12 21.2l1.8-1.8M7.8 12.4 5 15.6l2.6.4M16.2 12.4l2.8 3.2-2.6.4" />
      </svg>
    );
    case "cap": return (
      <svg aria-hidden="true" className={styles.glyph} viewBox="0 0 24 24" {...LINE}>
        <path d="M6 21V3.8" />
        <path d="M6 4.2h11.5l-2.4 4.1 2.4 4.1H6" />
      </svg>
    );
    case "rush": return (
      <svg aria-hidden="true" className={styles.glyph} viewBox="0 0 24 24" {...LINE}>
        <path d="M13.2 2.8 5.6 13.4h5.6l-.8 7.8 7.6-10.6h-5.6l.8-7.8Z" />
      </svg>
    );
  }
}

/**
 * One market event on Home's live pill: its icon in the ball a trader's face takes on a trade, then the
 * coin, then the phrase with its figure in the event's colour. The phone and the desktop header draw the
 * same line; `place` only picks each pill's ticker classes.
 */
export function TickerHintLine({ hint, place, roll, leaving = false }: Readonly<{
  hint: TickerHintView;
  place: "phone" | "desktop";
  /** Which of the pill's two roll-in animations plays (they alternate so each event replays it); null for none. */
  roll: "a" | "b" | null;
  /** The line rolling out under the next one (phone). */
  leaving?: boolean;
}>) {
  return (
    <span aria-hidden="true" className={clsx("tk-in", leaving && "tk-out", roll && `tk-${roll}`, styles.line)} data-hint={hint.kind} data-long-symbol={hint.coin.symbol.length > 16 || undefined}>
      <span className={styles.ball}><Glyph kind={hint.kind} tier={hint.tier} /></span>
      <Tile className={place === "desktop" ? kitSlots.tickerCoin : undefined} size="xs" src={hint.coin.logo} symbol={hint.coin.symbol} toneKey={hint.coin.toneKey} />
      <b className={place === "desktop" ? "tk-t" : clsx("ticker", styles.symbol)} dir="auto">{hint.coin.symbol}</b>
      {place === "desktop" ? (
        // One run of text, as a buy's sentence is on the desktop pill, so the words keep their own spacing.
        <span className="tk-tx">
          {hint.before ? `${hint.before} ` : null}<b className={clsx("num", styles.figure)}>{hint.figure}</b>{hint.after ? ` ${hint.after}` : null}
        </span>
      ) : <>
        {hint.before ? <span>{hint.before}</span> : null}
        <b className={clsx("num", styles.figure)}>{hint.figure}</b>
        {hint.after ? <span>{hint.after}</span> : null}
      </>}
    </span>
  );
}
