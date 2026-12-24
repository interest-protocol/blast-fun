"use client";

import type { AnswerPart } from "@blast/core/modules/assistant/contract.ts";
import { useEffect, useState } from "react";

import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";

import { nextStep, stepsOf, WRITE_EVERY_MS, writtenSoFar } from "./written.ts";

/** The answer as it writes itself. It shows at once when it was there before the chat opened, once stopped, and under reduced motion. */
export function useWritten(parts: readonly AnswerPart[], stopped: boolean): Readonly<{ parts: readonly AnswerPart[]; writing: boolean }> {
  const total = stepsOf(parts);
  const [step, setStep] = useState(total);
  const reduced = useReducedMotion();
  // Words were taken back.
  if (step > total) setStep(total);
  const writing = step < total && !stopped && !reduced;
  useEffect(() => {
    if (!writing) return;
    const timer = setInterval(() => setStep((now) => nextStep(now, total)), WRITE_EVERY_MS);
    return () => clearInterval(timer);
  }, [writing, total]);
  return { parts: writing ? writtenSoFar(parts, step) : parts, writing };
}
