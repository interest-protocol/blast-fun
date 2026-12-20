"use client";

import { KitButton } from "../../kit/KitButton.tsx";
import { useState } from "react";
import { HomeDisplay, TopCoins, TopToggle, DisplayMenu } from "./Display.tsx";

export function Example() {
  const [open, setOpen] = useState(false);
  const [top, setTop] = useState(false);
  const [focus, setFocus] = useState(false);
  return <HomeDisplay value={{ open, setOpen, top, setTop, focus, setFocus, rankings: <span>#1 MOON</span> }}>
    <TopToggle /><KitButton onClick={() => setOpen(true)}>Display</KitButton><DisplayMenu /><TopCoins />
  </HomeDisplay>;
}
