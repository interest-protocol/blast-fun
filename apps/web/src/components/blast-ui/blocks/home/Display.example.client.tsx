"use client";

import { useState } from "react";
import { HomeDisplay, TopCoins, TopToggle, DisplayMenu } from "./Display.tsx";

export function Example() {
  const [top, setTop] = useState(false);
  const [focus, setFocus] = useState(false);
  return <HomeDisplay value={{ top, setTop, focus, setFocus, rankings: <span>#1 MOON</span> }}>
    <TopToggle /><DisplayMenu /><TopCoins />
  </HomeDisplay>;
}
