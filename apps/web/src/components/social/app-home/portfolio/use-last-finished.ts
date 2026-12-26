"use client";

import { useState } from "react";

/**
 * The last finished read of one scope (a wallet, a set of wallets). `current` is null while a refresh is on its
 * way, the index lags or a read failed: none of those says a position is gone, so the last answer stands until
 * the next finished one. Another scope never inherits it.
 */
export function useLastFinished<T>(current: T | null, scope: string | undefined): T | null {
  const [last, setLast] = useState<Readonly<{ scope: string; value: T }> | null>(null);
  if (scope === undefined) return null;
  if (current !== null) {
    if (last?.value !== current || last.scope !== scope) setLast({ scope, value: current });
    return current;
  }
  return last?.scope === scope ? last.value : null;
}
