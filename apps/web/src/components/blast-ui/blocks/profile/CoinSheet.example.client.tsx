"use client";

import { useState, type ComponentProps } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinSheet } from "./CoinSheet.tsx";

/** Opens at once, and reopens from its button after a close. */
export function ExampleCoinSheet(props: Omit<ComponentProps<typeof CoinSheet>, "open" | "onClose">) {
  const [open, setOpen] = useState(true);
  return <>
    <KitButton onClick={() => setOpen(true)} size="sm" variant="line">Open the coin</KitButton>
    <CoinSheet {...props} open={open} onClose={() => setOpen(false)} />
  </>;
}
