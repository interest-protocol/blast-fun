"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { Suspense, use, useState, useTransition } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ShareIcon } from "../../Icons.tsx";
import type { PnlCard } from "./pnl-card.ts";
import { PnlCardDialog } from "./pnl-card-dialog.ts";

/** Keep the opener focused through the first code load. Only the real sheet takes focus. */
export function PnlCardButton({ snapshot, coin = false, row = false, label, text }: Readonly<{
  label?: string;
  snapshot: () => PnlCard;
  coin?: boolean;
  /** A list row's own card, beside its figures: the share icon and its words. On a narrow list the row draws them in its figure. */
  row?: boolean;
  text?: string;
}>) {
  const renderDialog = use(PnlCardDialog);
  const [card, setCard] = useState<PnlCard | null>(null);
  const [pending, start] = useTransition();
  function open() {
    const result = snapshot();
    start(() => setCard(result));
  }
  return <>
    {row ? <KitButton aria-haspopup="dialog" aria-label={label ?? "PnL card"} disabled={!renderDialog} icon={<ShareIcon />} onClick={open} size="sm" title={label} variant="line"><span>PnL card</span></KitButton> : <KitButton className={toolbar.action} aria-label={label} aria-haspopup="dialog" disabled={!renderDialog} onClick={open} size="sm" status={pending ? "busy" : "idle"} variant={coin ? undefined : "line"}>
      {text ?? (coin ? "Coin card" : "PnL card")}
    </KitButton>}
    <Suspense fallback={null}>
      {card && renderDialog ? renderDialog({ card, onClose: () => setCard(null) }) : null}
    </Suspense>
  </>;
}
