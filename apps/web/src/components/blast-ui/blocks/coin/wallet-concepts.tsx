import type { ReactNode } from "react";
import { UserIcon } from "../../Icons.tsx";
import { LOCK_SHAPE } from "../../kit/icons.tsx";
import styles from "./wallet-concepts.module.css";

/**
 * One concept, one icon, one name (docs/design-system/BLAST-DESIGN-SYSTEM.md#one-concept-one-icon-one-name).
 * Every wallet or trade concept is drawn from here, in lists, tags, menus and chart markers alike; its hue
 * lives in wallet-concepts.module.css and its name and definition in launchpad/activity/wallet-labels.ts.
 */
export type WalletConcept = "deployer" | "whale" | "sniper" | "smart-money" | "vested";

/** Each concept's glyph, knocked out of its disc: a 24-unit disc centred on (12, 12). */
const EMBLEMS: Readonly<Record<WalletConcept, ReactNode>> = {
  deployer: <path transform="translate(-1.6) scale(.91)" d="M5 15h1a8 8 0 0 1 5-7.4V12h1.7V6.8a1 1 0 0 1 1-1h.6a1 1 0 0 1 1 1V12H17V7.6a8 8 0 0 1 5 7.4h1v2a43 43 0 0 1-18 0Z" />,
  whale: <path transform="translate(-1.6) scale(.91)" d="M14 12C16 8 19 7 24 7c-1 6-4 8-8 9v4h-4v-4c-4-1-7-3-8-9 5 0 8 1 10 5Z" />,
  "smart-money": <><path d="M4.6 17.4 8.6 13l3 2.6 3-3.4" fill="none" stroke="var(--card)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /><circle cx="15.4" cy="11.4" r="2.3" /></>,
  sniper: <g fill="none" stroke="var(--card)" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4.5" /><path d="M12 4.5v3m0 9v3M4.5 12h3m9 0h3" /></g>,
  vested: <g transform="translate(5.5 5.5) scale(.54)" fill="none" stroke="var(--card)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">{LOCK_SHAPE}</g>,
};

/**
 * A concept's tag: its glyph knocked out of a disc in its hue. The same mark in the Overlays legend, on a chart
 * marker's corner, in the Trades and Holders lists and in every card. `name` adds the word beside it where a layout
 * asks for it (`--concept-name`).
 */
export function WalletConceptIcon({ concept, name }: Readonly<{ concept: WalletConcept; name?: string }>) {
  return <span className={styles.icon} data-wallet-label={concept} aria-hidden="true">
    <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="currentColor" /><g fill="var(--card)">{EMBLEMS[concept]}</g></svg>
    {name && <span className={styles.name}>{name}</span>}
  </span>;
}

/** The chart's signal groups, each a concept. */
export type SignalName = "Dev" | "Smart Money" | "Whale";
export const SIGNAL_CONCEPTS: Readonly<Record<SignalName, WalletConcept>> = { Dev: "deployer", "Smart Money": "smart-money", Whale: "whale" };
type Side = "buy" | "sell" | "both";

/**
 * A trader's tag on the chart: a face ringed in the trade's side, with the concept's tag in its top right corner.
 * Every trader marker has this shape and size (the chart's people bubbles draw the same); Dev, Smart Money and
 * Whale differ only by the corner tag. `face` defaults to the anonymous wallet; further groups line up leftwards.
 */
export function TraderTag({ side, concepts = [], face }: Readonly<{ side: Side; concepts?: readonly WalletConcept[]; face?: ReactNode }>) {
  return <span className={styles.tag} data-trade-side={side} aria-hidden="true">
    {face ?? <span className={styles.face}><UserIcon /></span>}
    <ConceptCorner concepts={concepts} />
  </span>;
}

/**
 * The concept tags an avatar wears, in its top right corner: the one place every avatar carries them (chart markers,
 * the chart's people bubbles, the Trades list). Its parent is the positioned avatar; nothing renders without a concept.
 */
export function ConceptCorner({ concepts }: Readonly<{ concepts: readonly WalletConcept[] }>) {
  if (!concepts.length) return null;
  return <span className={styles.corner} aria-hidden="true">{concepts.map(concept => <WalletConceptIcon key={concept} concept={concept} />)}</span>;
}
