"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { Suspense, use, useState, useTransition } from "react";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ShareIcon } from "./identity-actions.tsx";
import type { PnlCard } from "./pnl-card.ts";
import { PnlCardDialog } from "./pnl-card-dialog.ts";

/** Keep the opener focused through the first code load. Only the real sheet takes focus. */
export function PnlCardButton({ snapshot, coin = false, icon = false, label, text }: Readonly<{
  label?: string;
  snapshot: () => PnlCard;
  coin?: boolean;
  /** A row's own card: the share icon, named by `label`. */
  icon?: boolean;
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
    {icon ? <IconButton aria-haspopup="dialog" aria-label={label ?? "PnL card"} disabled={!renderDialog} hit onClick={open} size="sm" title={label}><ShareIcon /></IconButton> : <KitButton className={toolbar.action} aria-label={label} aria-haspopup="dialog" disabled={!renderDialog} onClick={open} size="sm" status={pending ? "busy" : "idle"} variant={coin ? undefined : "line"}>
      {text ?? (coin ? "Coin card" : "PnL card")}
    </KitButton>}
    <Suspense fallback={null}>
      {card && renderDialog ? renderDialog({ card, onClose: () => setCard(null) }) : null}
    </Suspense>
  </>;
}
