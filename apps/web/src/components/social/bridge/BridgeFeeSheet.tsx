"use client";

import { useId, useRef } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Sheet, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";

/** Direct routes without a guaranteed amount can charge a different final fee. */
export function BridgeFeeSheet({ open, onBack, onSend, onClosed }: Readonly<{
  open: boolean;
  onBack: () => void;
  onSend: () => void;
  onClosed: () => void;
}>) {
  const titleId = useId();
  const back = useRef<HTMLButtonElement>(null);
  return (
    <Sheet hasCta initialFocus={() => back.current} labelledBy={titleId} onClosed={onClosed} onRequestClose={onBack} open={open}>
      <SheetHeading id={titleId} title="Final fee may change" />
      <SheetCta>
        <KitButton onClick={onBack} ref={back} size="xl">Back</KitButton>
        <KitButton onClick={onSend} size="xl" variant="primary">Send</KitButton>
      </SheetCta>
    </Sheet>
  );
}
