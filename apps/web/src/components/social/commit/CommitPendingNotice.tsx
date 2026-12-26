"use client";

import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";

/** A commitment on its way: what is known of it, and the way to its transaction. */
export function CommitPendingNotice({ pending }: Readonly<{ pending: Readonly<{ message: string; digest?: string }> }>) {
  const { explorer } = useDevicePrefs();
  const href = pending.digest ? explorerTransactionUrl(explorer, pending.digest) : null;
  return <span data-commit-pending="">
    {pending.message}{href ? <> <a href={href} target="_blank" rel="noreferrer">View transaction</a></> : null}
  </span>;
}
