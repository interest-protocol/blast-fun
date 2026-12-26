"use client";

import { useState } from "react";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RetryingCardImage } from "./RetryingCardImage.tsx";
import styles from "./SharedCard.module.css";

/** A crew card someone shared: the card, then the way to the person behind it. */
export function SharedCard({ alt, callsign, src }: Readonly<{ alt: string; callsign: string; src: string }>) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [round, setRound] = useState(0);
  return (
    <div className={styles.shared}>
      <div aria-busy={state === "loading" || undefined} className={styles.frame} data-state={state}>
        {state === "failed"
          ? <EmptyState role="alert" title="This card couldn’t load" action={<KitButton onClick={() => { setRound(round + 1); setState("loading"); }} size="sm">Try again</KitButton>} />
          : <RetryingCardImage key={round} alt={alt} className={styles.card} height={1500} onGiveUp={() => setState("failed")} onLoad={() => setState("ready")} priority src={src} unoptimized width={2100} />}
      </div>
      <KitButtonLink href={`/@${callsign}`} prefetch={false} variant="primary">See @{callsign}</KitButtonLink>
    </div>
  );
}
