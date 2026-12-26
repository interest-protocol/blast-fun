"use client";

import { TransactionDelayDialog } from "./TransactionDelayDialog.tsx";

/** The delay dialog with a Cancel that does nothing, for the catalog. */
export function TransactionDelayExample(props: Readonly<{ action: string; seconds: number }>) {
  return <TransactionDelayDialog {...props} onCancel={() => undefined} />;
}
