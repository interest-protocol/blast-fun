"use client";

import { useState, type ComponentProps } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { PositionSheet } from "./PositionSheet.tsx";

/** Opens at once, and reopens from its button after a close. */
export function ExamplePositionSheet(props: Omit<ComponentProps<typeof PositionSheet>, "open" | "onClose">) {
  const [open, setOpen] = useState(true);
  return <>
    <KitButton onClick={() => setOpen(true)} size="sm" variant="line">Open position</KitButton>
    <PositionSheet {...props} open={open} onClose={() => setOpen(false)} />
  </>;
}
