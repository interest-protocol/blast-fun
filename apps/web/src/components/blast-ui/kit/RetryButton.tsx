"use client";

import { useState } from "react";
import { KitButton } from "./KitButton.tsx";

type RetryButtonProps = Readonly<{
  /** Reads again. What it returns is waited for, so a second press cannot start the read over. */
  retry: () => unknown;
}>;

/** "Try again" after a read that failed. */
export function RetryButton({ retry }: RetryButtonProps) {
  const [busy, setBusy] = useState(false);
  const press = () => {
    setBusy(true);
    void new Promise(resolve => { resolve(retry()); }).finally(() => setBusy(false));
  };
  // `aria-disabled` keeps the focus on the button while it waits.
  return <KitButton size="sm" loading={busy} loadingLabel="Trying again" aria-disabled={false} onClick={press}>Try again</KitButton>;
}
