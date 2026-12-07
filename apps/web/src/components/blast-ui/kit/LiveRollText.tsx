"use client";

import { useState } from "react";

import { RollText } from "./Delta.tsx";
import { NO_FIGURE } from "./Figures.tsx";

/** Mounts and coverage gaps have no preceding figure to animate from. */
export function LiveRollText({ text }: Readonly<{ text: string | null }>) {
  const [seen, setSeen] = useState<{ text: string | null; before?: string; tick: number }>({ text, tick: 0 });
  if (seen.text !== text) setSeen({ text, before: seen.text ?? undefined, tick: seen.tick + 1 });
  return <RollText before={seen.before} text={text ?? NO_FIGURE} tick={seen.tick} />;
}
