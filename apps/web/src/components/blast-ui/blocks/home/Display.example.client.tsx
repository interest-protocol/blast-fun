"use client";

import { HomeDisplay } from "#web/components/blast-ui/controls.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { useState } from "react";
import { TopCoins, TopToggle, DisplayMenu } from "./Display.tsx";

export function Example() {
  const [open, setOpen] = useState(false);
  const [top, setTop] = useState(false);
  const [side, setSide] = useState(true);
  const [focus, setFocus] = useState(false);
  return <HomeDisplay value={{ open, setOpen, top, setTop, side, setSide, focus, setFocus }}>
    <TopToggle /><KitButton onClick={() => setOpen(true)}>Display</KitButton><DisplayMenu />
    <TopCoins><div>#1 MOON</div><div>MOON · bought 5 SUI</div></TopCoins>
  </HomeDisplay>;
}
