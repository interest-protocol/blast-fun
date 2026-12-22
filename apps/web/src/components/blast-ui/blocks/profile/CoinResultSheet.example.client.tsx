"use client";

import { useState, type ComponentProps } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinResultSheet } from "./CoinResultSheet.tsx";

/** Opens at once, and reopens from its button after a close. */
export function ExampleCoinResultSheet(props: Omit<ComponentProps<typeof CoinResultSheet>, "open" | "onClose">) {
  const [open, setOpen] = useState(true);
  return <>
    <KitButton onClick={() => setOpen(true)} size="sm" variant="line">Open the coin</KitButton>
    <CoinResultSheet {...props} open={open} onClose={() => setOpen(false)} />
  </>;
}
