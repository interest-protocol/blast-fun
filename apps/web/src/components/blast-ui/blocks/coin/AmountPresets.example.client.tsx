"use client";

import { useState } from "react";

import { amountPicks, type AmountPick } from "../../preset-prefs.ts";
import { AmountPresets } from "./AmountPresets.tsx";

const HELD = 2_000;
const shareOf = (pick: AmountPick) => (pick === "max" ? HELD : (HELD * Number(pick)) / 100);

/** The line under an amount, over a balance of 2,000: press Edit to set the percents. */
export function AmountPresetsExample({ start = 0, waiting = false }: Readonly<{ start?: number; waiting?: boolean }>) {
  const [amount, setAmount] = useState(start);
  return <div className="k-amt">
    <output className="num">{amount.toLocaleString("en-US")} USDC</output>
    <div className="k-amt-sub"><span>${amount.toLocaleString("en-US")}</span>
      <AmountPresets selected={(percents) => amountPicks(percents).find((pick) => shareOf(pick) === amount) ?? null} onPick={waiting ? undefined : (pick) => setAmount(pick === null ? 0 : shareOf(pick))} /></div>
  </div>;
}
