"use client";

import { useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { TradeSheet } from "./TradeSheet.tsx";

export function Example() {
  const [open, setOpen] = useState(false);
  return <>
    <KitButton onClick={() => setOpen(true)}>Trade</KitButton>
    <TradeSheet title="Trade $QSUI" open={open} onClose={() => setOpen(false)}>Your balance · 25 QSUI</TradeSheet>
  </>;
}
