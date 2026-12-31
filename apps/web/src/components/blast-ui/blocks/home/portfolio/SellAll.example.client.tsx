"use client";

import type { ReactNode } from "react";
import { SellAllSheet } from "./SellAllSheet.tsx";

const noop = () => {};

/** Catalog only: the open sheet with a way back that goes nowhere. */
export function SellAllSheetExample({ children }: Readonly<{ children: ReactNode }>) {
  return <SellAllSheet onBack={noop} open>{children}</SellAllSheet>;
}
