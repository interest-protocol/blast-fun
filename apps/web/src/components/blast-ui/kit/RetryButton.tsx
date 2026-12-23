"use client";

import { useState } from "react";
import { KitButton } from "./KitButton.tsx";

type RetryButtonProps = Readonly<{
  /** Reads again. What it returns is waited for, so a second press cannot start the read over. */
  retry: () => unknown;
  /** Beside rows that are there, instead of alone in an empty list. */
  line?: boolean;
}>;

/** "Try again" after a read that failed. */
export function RetryButton({ retry, line = false }: RetryButtonProps) {
  const [busy, setBusy] = useState(false);
  const press = async () => {
    setBusy(true);
    try {
      await retry();
    } finally {
      setBusy(false);
    }
  };
  // `aria-disabled` keeps the focus on the button while it waits.
  return <KitButton size="sm" variant={line ? "line" : "default"} loading={busy} loadingLabel="Trying again" aria-disabled={false} onClick={() => void press()}>Try again</KitButton>;
}
