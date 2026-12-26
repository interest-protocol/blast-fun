import { FlagIcon, PlusIcon, TrendIcon } from "../../Icons.tsx";
import clsx from "clsx";

import { kitSlots } from "../../kit/board-slots.ts";

import { Flame } from "../../kit/icons-coin.tsx";
import { Tile } from "../../kit/Tile.tsx";
import { StripLine } from "./phone/StripLine.tsx";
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
 * One market event on Home's live pill: the coin and a short phrase with its figure in the event's colour, and the
 * event's icon in a ball. On the desktop header the ball leads, where a trader's face sits on a trade. On the phone
 * the event has a trade's own frame (`StripLine`), with the ball at the end, where a trade has its amount.
 */
export function TickerHintLine({ hint, place, roll, leaving }: Readonly<{
  hint: TickerHintView;
  place: "phone" | "desktop";
  /** Which of the pill's two roll-in animations plays (they alternate so each event replays it); null for none. */
  roll: "a" | "b" | null;
  /** The line rolling out under the next one (phone). */
  leaving?: boolean;
}>) {
  const { coin } = hint;
  const ball = <span className={styles.ball}><Glyph kind={hint.kind} tier={hint.tier} /></span>;
  // One run of text, so the words keep their own spacing.
  const phrase = <span className="tk-tx">
    {hint.before ? `${hint.before} ` : null}<b className={clsx("num", styles.figure)}>{hint.figure}</b>{hint.after ? ` ${hint.after}` : null}
  </span>;
  if (place === "phone") return <StripLine after={phrase} className={styles.line} coin={coin} data-hint={hint.kind} end={ball} leaving={leaving} roll={roll} />;
  return (
    <span aria-hidden="true" className={clsx("tk-in", roll && `tk-${roll}`, styles.line)} data-hint={hint.kind}>
      {ball}
      <Tile className={kitSlots.tickerCoin} size="xs" src={coin.logo} symbol={coin.symbol} toneKey={coin.toneKey} />
      <b className="tk-t" dir="auto">{coin.symbol}</b>
      {phrase}
    </span>
  );
}
