"use client";

import { useState } from "react";
import { KitButton } from "./kit/KitButton.tsx";
import { RollingFigure } from "./RollingFigure.tsx";

/** Catalog only: each press is a new trade. */
export function RollingUpdate({ figures }: Readonly<{ figures: readonly (readonly [text: string, amount: number])[] }>) {
  const [tick, setTick] = useState(0);
  const [text, amount] = figures[tick % figures.length]!;
  return (
    <KitButton aria-label="Update figure" onClick={() => setTick(value => value + 1)}>
      <RollingFigure amount={amount} cause={String(tick)} text={text} />
    </KitButton>
  );
}
