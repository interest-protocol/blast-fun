"use client";

import { useState } from "react";
import { ChartBarsIcon, ChartCandlesIcon } from "../Icons.tsx";
import { KitMenu, KitMenuPopup, KitMenuRadioGroup, KitMenuRadioItem, KitMenuTrigger } from "./KitPopover.tsx";

export function RadioMenuExample() {
  const [value, setValue] = useState("candles");
  return <KitMenu defaultOpen>
    <KitMenuTrigger>Chart style</KitMenuTrigger>
    <KitMenuPopup aria-label="Chart style">
      <KitMenuRadioGroup value={value} onValueChange={setValue}>
        <KitMenuRadioItem value="candles" icon={<ChartCandlesIcon />}>Candles</KitMenuRadioItem>
        <KitMenuRadioItem value="bars" icon={<ChartBarsIcon />}>Bars</KitMenuRadioItem>
      </KitMenuRadioGroup>
    </KitMenuPopup>
  </KitMenu>;
}
