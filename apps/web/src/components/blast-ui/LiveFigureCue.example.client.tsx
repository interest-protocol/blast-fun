"use client";

import { useState } from "react";
import { KitButton } from "./kit/KitButton.tsx";
import { LiveFigureCue } from "./LiveFigureCue.tsx";

export function PriceUpdate() {
  const [tick, setTick] = useState(0);
  const price = tick % 2 ? "$1.53" : "$1.52";
  return (
    <KitButton aria-label="Update price" onClick={() => setTick(value => value + 1)}>
      <LiveFigureCue tradeId={String(tick)} value={price}>{price}</LiveFigureCue>
    </KitButton>
  );
}
