"use client";

import { useState } from "react";
import { FoldedBalances } from "./FoldedBalances.tsx";

/** Catalog only: the row folds and unfolds on press. */
export function FoldedBalancesExample({ open: first = false }: Readonly<{ open?: boolean }>) {
  const [open, setOpen] = useState(first);
  return <FoldedBalances count={6} open={open} toggle={() => setOpen(!open)} total="$0.17" />;
}
