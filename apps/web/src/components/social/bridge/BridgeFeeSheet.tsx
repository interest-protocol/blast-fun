"use client";

import { useId, useRef } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { Sheet, SheetCta, SheetHeading, type SheetProps } from "#web/components/blast-ui/Sheet.tsx";

/** Direct routes without a guaranteed amount can charge a different final fee. */
export function BridgeFeeSheet({ open, onBack, onSend, onClosed, surface }: Readonly<{
  open: boolean;
  /** `kit` on Home, so it matches the Bridge dialog it opens from. */
  surface?: SheetProps["surface"];
  onBack: () => void;
  onSend: () => void;
  onClosed: () => void;
}>) {
  const titleId = useId();
  const back = useRef<HTMLButtonElement>(null);
  return (
    <Sheet hasCta initialFocus={() => back.current} labelledBy={titleId} onClosed={onClosed} onRequestClose={onBack} open={open} surface={surface}>
      <SheetHeading id={titleId} title="Final fee may change" />
      <SheetCta>
        <Button onClick={onBack} ref={back} size="lg" variant="secondary">Back</Button>
        <Button onClick={onSend} size="lg" variant="primary">Send</Button>
      </SheetCta>
    </Sheet>
  );
}
