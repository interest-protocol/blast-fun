"use client";

import { useRef } from "react";
import { KitButton } from "./KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "./KitDialog.tsx";

export function TransactionDelayDialog({ action, seconds, onCancel }: Readonly<{
  action: string;
  seconds: number;
  onCancel: () => void;
}>) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <KitDialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <KitDialogPopup initialFocus={cancel} strongBackdrop>
        <KitDialogHeader title={<span role="status">{action} in {seconds}s</span>} closeLabel="Cancel transaction" />
        <KitButton ref={cancel} variant="primary" size="xl" block onClick={onCancel}>Cancel</KitButton>
      </KitDialogPopup>
    </KitDialog>
  );
}
