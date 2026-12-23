"use client";

import { useState } from "react";

import { SmoothHeight } from "./form-motion.tsx";
import { KitButton } from "./KitButton.tsx";

export function SmoothHeightExample() {
  const [shown, setShown] = useState(false);
  return <>
    <SmoothHeight>{shown ? <div>Not enough SUI</div> : null}</SmoothHeight>
    <KitButton onClick={() => setShown(!shown)}>{shown ? "Hide the line" : "Show the line"}</KitButton>
  </>;
}
