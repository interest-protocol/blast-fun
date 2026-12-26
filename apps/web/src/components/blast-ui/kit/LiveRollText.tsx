"use client";

import { useState } from "react";

import { RollText } from "./Delta.tsx";

/** Mounts and coverage gaps have no preceding figure to animate from; a missing figure draws nothing, never a dash. */
export function LiveRollText({ text }: Readonly<{ text: string | null }>) {
  const [seen, setSeen] = useState<{ text: string | null; before?: string; tick: number }>({ text, tick: 0 });
  if (seen.text !== text) setSeen({ text, before: seen.text ?? undefined, tick: seen.tick + 1 });
  return <RollText before={seen.before} text={text ?? ""} tick={seen.tick} />;
}
