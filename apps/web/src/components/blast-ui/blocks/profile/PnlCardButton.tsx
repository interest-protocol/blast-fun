"use client";

import { createContext, use, type ComponentType, Suspense, useState, useTransition } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { PnlCard } from "#web/components/social/profile/pnl-card.ts";

export const PnlCardDialog = createContext<ComponentType<{ card: PnlCard; onClose: () => void }> | null>(null);

/** Keep the opener focused through the first code load. Only the real sheet takes focus. */
export function PnlCardButton({ snapshot, coin = false, label }: Readonly<{ label?: string; snapshot: () => PnlCard; coin?: boolean }>) {
  const PnlCardSheet = use(PnlCardDialog);
  const [card, setCard] = useState<PnlCard | null>(null);
  const [pending, start] = useTransition();
  function open() {
    const result = snapshot();
    start(() => setCard(result));
  }
  return <>
    <KitButton aria-label={label} aria-haspopup="dialog" disabled={!PnlCardSheet} onClick={open} size="sm" status={pending ? "busy" : "idle"} variant={coin ? undefined : "line"}>
      {coin ? "Coin card" : "PnL card"}
    </KitButton>
    <Suspense fallback={null}>
      {card && PnlCardSheet ? <PnlCardSheet card={card} onClose={() => setCard(null)} /> : null}
    </Suspense>
  </>;
}
