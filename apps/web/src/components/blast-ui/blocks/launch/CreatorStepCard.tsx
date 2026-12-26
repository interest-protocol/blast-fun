import clsx from "clsx";
import type { ReactNode } from "react";

import { KitButton } from "../../kit/KitButton.tsx";
import styles from "./CreatorStepCard.module.css";

export type CreatorStepTone = "upcoming" | "open" | "funded" | "closed";

/**
 * The creator's own card on their presale: the stage as a status chip, one line on what happens
 * next, and Share while it raises. It has no close or launch control: the terms are fixed at
 * publish and Blast's keeper settles, launches or refunds the sale by itself.
 */
export function CreatorStepCard({ stage, tone, children, onShare }: Readonly<{
  /** The stage's word ("Live", "Funded"), coloured by the shared `.status` tones. */
  stage: string;
  tone: CreatorStepTone;
  /** The next step in one short sentence. */
  children: ReactNode;
  /** Shown while sharing still helps the sale (before it opens and while it raises). */
  onShare?: () => void;
}>) {
  return (
    <section aria-label="Your presale" className={clsx("card", styles.card)}>
      <div className={styles.head}>
        <h2 className={styles.title}>Your presale</h2>
        <span className="status" data-tone={tone}>{stage}</span>
      </div>
      <p className={styles.say}>{children}</p>
      {onShare ? <KitButton block onClick={onShare} size="lg">Share presale</KitButton> : null}
    </section>
  );
}
