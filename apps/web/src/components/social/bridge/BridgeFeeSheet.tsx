"use client";

import { useId, useRef } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { Sheet, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";

/** Direct routes without a guaranteed amount can charge a different final fee. */
export function BridgeFeeSheet({ open, onBack, onSend, onClosed }: Readonly<{
  open: boolean;
  onBack: () => void;
  onSend: () => void;
  onClosed: () => void;
}>) {
  const titleId = useId();
  const leadId = useId();
  const back = useRef<HTMLButtonElement>(null);
  return (
    <Sheet describedBy={leadId} hasCta initialFocus={() => back.current} labelledBy={titleId} onClosed={onClosed} onRequestClose={onBack} open={open}>
      <SheetHeading id={titleId} lead="The final bridge fee can change. Send anyway?" leadId={leadId} title="Final fee may change" />
      <SheetCta>
        <Button onClick={onBack} ref={back} size="lg" variant="secondary">Back</Button>
        <Button onClick={onSend} size="lg" variant="primary">Send</Button>
      </SheetCta>
    </Sheet>
  );
}
