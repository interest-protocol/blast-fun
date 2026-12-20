"use client";

import { HomeDisplay } from "#web/components/blast-ui/controls.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { useState } from "react";
import { TopChoice, TopCoins, TopToggle, DisplayMenu } from "./Display.tsx";

export function Example() {
  const [open, setOpen] = useState(false);
  const [top, setTop] = useState(false);
  const [tape, setTape] = useState(false);
  const [focus, setFocus] = useState(false);
  return <HomeDisplay value={{ open, setOpen, top, setTop, focus, setFocus, tape, setTape }}>
    <TopToggle /><KitButton onClick={() => setOpen(true)}>Display</KitButton><DisplayMenu /><TopCoins><TopChoice />{tape ? "Waiting for trades" : "#1 MOON"}</TopCoins>
  </HomeDisplay>;
}
