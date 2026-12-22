"use client";

import { useState } from "react";
import { CoinNameControl } from "./CoinNameControl.tsx";
import { CoinNameExample } from "./CoinNameForm.example.client.tsx";

export function CoinNameControlExample({ named, opened = false, pending = false, closed = false }: Readonly<{ named?: string; opened?: boolean; pending?: boolean; closed?: boolean }>) {
  const [open, setOpen] = useState(opened);
  const live = named ? { name: named, url: `https://blast.fun/coin/${named}` } : null;
  const sale = closed ? null : { open, onOpenChange: setOpen, pending, children: open ? <CoinNameExample /> : null };
  return <CoinNameControl live={live} sale={sale} />;
}
