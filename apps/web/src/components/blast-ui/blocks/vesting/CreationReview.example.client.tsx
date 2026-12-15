"use client";
import { useState, type ReactNode } from "react";
import { KitButton } from "../../kit/KitButton.tsx";

export function DemoTrigger({ render }: Readonly<{ render(open: boolean, close: () => void): ReactNode }>) {
  const [open, setOpen] = useState(false);
  return <>
    <KitButton onClick={() => setOpen(true)}>Review vesting</KitButton>
    {render(open, () => setOpen(false))}
  </>;
}
