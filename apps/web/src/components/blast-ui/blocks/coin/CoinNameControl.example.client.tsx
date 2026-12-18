"use client";

import { useState } from "react";
import { CoinNameControl } from "./CoinNameControl.tsx";
import { CoinNameExample } from "./CoinNameForm.example.client.tsx";

export function CoinNameControlExample({ named = false, opened = false, pending = false }: Readonly<{ named?: boolean; opened?: boolean; pending?: boolean }>) {
  const [open, setOpen] = useState(opened);
  if (named) return <CoinNameControl name="x69" copyValue="https://blast.fun/coin/x69" />;
  return <CoinNameControl open={open} onOpenChange={setOpen} pending={pending}>{open ? <CoinNameExample /> : null}</CoinNameControl>;
}
