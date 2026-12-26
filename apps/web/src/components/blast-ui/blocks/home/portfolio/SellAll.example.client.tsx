"use client";

import type { ReactNode } from "react";
import { SellAllSheet } from "./SellAllSheet.tsx";

/** Catalog only: the open sheet, whose Back does nothing. */
export function SellAllSheetExample({ children }: Readonly<{ children: ReactNode }>) {
  return <SellAllSheet onBack={() => {}} open>{children}</SellAllSheet>;
}
