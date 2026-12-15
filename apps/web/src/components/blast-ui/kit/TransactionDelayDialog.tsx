"use client";

import { useRef } from "react";
import styles from "./TransactionDelayDialog.module.css";
import { KitButton } from "./KitButton.tsx";
import { KitDialog, KitDialogTitle, KitDialogPopup } from "./KitDialog.tsx";

export function TransactionDelayDialog({ action, seconds, onCancel }: Readonly<{
  action: string;
  seconds: number;
  onCancel: () => void;
}>) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <KitDialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <KitDialogPopup className={styles.popup} initialFocus={cancel} strongBackdrop>
        <KitDialogTitle><span role="status">{action} in {seconds}s</span></KitDialogTitle>
        <KitButton ref={cancel} variant="primary" size="xl" block onClick={onCancel}>Cancel</KitButton>
      </KitDialogPopup>
    </KitDialog>
  );
}
