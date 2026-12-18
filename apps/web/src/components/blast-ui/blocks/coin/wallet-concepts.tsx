import type { ReactNode } from "react";
import { LOCK_SHAPE } from "../../kit/icons.tsx";
import styles from "./wallet-concepts.module.css";

/**
 * One concept, one icon, one name (docs/design-system/BLAST-DESIGN-SYSTEM.md#one-concept-one-icon-one-name).
 * Every wallet or trade concept is drawn from here, in lists, tags, menus and chart markers alike; its hue
 * lives in wallet-concepts.module.css and its name and definition in launchpad/activity/wallet-labels.ts.
 */
export type WalletConcept = "deployer" | "whale" | "sniper" | "smart-money" | "vested";

/** The bare outline, on a 24-unit grid with a 1.8 stroke, for tags, rows and menus. */
const OUTLINES: Readonly<Record<WalletConcept, ReactNode>> = {
  deployer: <path d="M5 15.5a7 7 0 0 1 14 0M10 9.4V6.5h4v2.9M3 15.5h18v2.8H3Z" />,
  whale: <path d="M12 10.3C13.7 6.9 16.3 6 20.6 6c-.9 5.1-3.4 6.9-6.9 7.7V17h-3.4v-3.3C6.9 12.9 4.3 11.1 3.4 6c4.3 0 6.9.9 8.6 4.3Z" />,
  sniper: <><circle cx="12" cy="12" r="8" /><path d="M12 1v6m0 10v6M1 12h6m10 0h6" /><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" /></>,
  "smart-money": <path d="M3 17.5 8.5 11.5l4 3.5 5.7-6.5M21.5 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" />,
  vested: LOCK_SHAPE,
};

/** A concept's icon, bare in its hue. `name` adds its name beside it where a layout asks for the word (`--concept-name`). */
export function WalletConceptIcon({ concept, name }: Readonly<{ concept: WalletConcept; name?: string }>) {
  return <span className={styles.icon} data-wallet-label={concept} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{OUTLINES[concept]}</svg>
    {name && <span className={styles.name}>{name}</span>}
  </span>;
}

/** The chart's signal groups. Each is a concept: its disc carries the concept's glyph and hue. */
export type SignalName = "Dev" | "Smart Money" | "Top Traders" | "Large trades";
type Side = "buy" | "sell" | "both";

/** Knock-outs on the 24-unit disc centred on (13, 16); the buy/sell badge takes the top right, so nothing ends there. */
function Emblem({ name }: Readonly<{ name: SignalName }>) {
  switch (name) {
    case "Dev":
      return <path transform="translate(-.6 4) scale(.91)" d="M5 15h1a8 8 0 0 1 5-7.4V12h1.7V6.8a1 1 0 0 1 1-1h.6a1 1 0 0 1 1 1V12H17V7.6a8 8 0 0 1 5 7.4h1v2a43 43 0 0 1-18 0Z" />;
    case "Smart Money":
      return <><path d="M5.6 21.4 9.6 17l3 2.6 3-3.4" fill="none" stroke="var(--card)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /><circle cx="16.4" cy="15.4" r="2.3" /></>;
    case "Top Traders":
      // Retired with the Top Traders layer (merged into Smart Money); the crown is for leaderboard ranks only.
      return <path transform="translate(-.6 4) scale(.91)" d="M5 8.5 10 12l4-6.5 4 6.5 5-3.5-2.4 8h-13Zm3 9.7h12v1.9H8Z" />;
    case "Large trades":
      return <path transform="translate(-.6 4) scale(.91)" d="M14 12C16 8 19 7 24 7c-1 6-4 8-8 9v4h-4v-4c-4-1-7-3-8-9 5 0 8 1 10 5Z" />;
  }
}

function Arrow({ sell }: Readonly<{ sell?: boolean }>) {
  return <g transform={sell ? "translate(24 23) rotate(180)" : "translate(24 9)"}>
    <circle r="7" fill="var(--card)" />
    <path d="M0 4V-4M-3.5-.5 0-4l3.5 3.5" stroke={sell ? "var(--coin-chart-down)" : "var(--coin-chart-up)"}
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </g>;
}

/** A chart marker: the concept's disc, its side as a corner arrow (never a change of hue), and a dot per other group. */
export function SignalGlyph({ name, side, others }: Readonly<{ name: SignalName; side: Side; others?: readonly SignalName[] }>) {
  return <svg className={styles.glyph} data-signal={name} aria-hidden="true" viewBox="0 0 32 32">
    <circle cx="13" cy="16" r="12" fill="currentColor" stroke="var(--card)" strokeWidth="1.75" />
    <g fill="var(--card)"><Emblem name={name} /></g>
    {others?.map((group, i) => <circle key={group} className={styles.extra} data-signal={group}
      cx={6 + i * 9} cy="26" r="5" fill="currentColor" stroke="var(--card)" strokeWidth="1.5" />)}
    {side !== "sell" && <Arrow />}
    {side !== "buy" && <Arrow sell />}
  </svg>;
}
