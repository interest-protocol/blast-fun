"use client";

import type { ComponentProps } from "react";
import { SellAllExample } from "./example-sell-all.tsx";
import { SellAllSheet } from "./SellAllSheet.tsx";

/** Catalog only: the open sheet, whose Back does nothing. */
export function SellAllSheetExample({ state }: Pick<ComponentProps<typeof SellAllExample>, "state">) {
  return <SellAllSheet onBack={() => {}} open><SellAllExample phone state={state} /></SellAllSheet>;
}
