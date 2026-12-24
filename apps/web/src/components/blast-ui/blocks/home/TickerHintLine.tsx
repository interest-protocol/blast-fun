import { FlagIcon, PlusIcon, TrendIcon } from "../../Icons.tsx";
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

const GLYPH = { className: styles.glyph, strokeWidth: 2.2 } as const;

/** Each event's own glyph: a ring for bonding, a sealed ring for bonded, a plus for a launch, a flag for a market cap, a rising line for a rush of buys, the HOT flame. */
function Glyph({ kind, tier }: Readonly<{ kind: TickerHintKind; tier: number }>) {
  switch (kind) {
    case "bonding": return <Ring bps={tier} />;
    case "volume": return <span className={styles.flame}><Flame /></span>;
    case "bonded": return (
      <svg aria-hidden="true" className={styles.glyph} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="8.5" />
        <path d="m8.4 12.3 2.4 2.4 4.8-5.2" />
      </svg>
    );
    case "launch": return <PlusIcon {...GLYPH} />;
    case "cap": return <FlagIcon {...GLYPH} />;
    case "rush": return <TrendIcon {...GLYPH} />;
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
