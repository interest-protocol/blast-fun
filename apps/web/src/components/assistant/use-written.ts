"use client";

import type { AnswerPart } from "@blast/core/modules/assistant/contract.ts";
import { useEffect, useState } from "react";

import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";

import { nextStep, stepsOf, WRITE_EVERY_MS, writtenSoFar } from "./written.ts";

/** The answer as it writes itself. What was there when the chat opened shows at once, and so does all of it under reduced motion. */
export function useWritten(parts: readonly AnswerPart[]): Readonly<{ parts: readonly AnswerPart[]; writing: boolean }> {
  const total = stepsOf(parts);
  const [step, setStep] = useState(total);
  const reduced = useReducedMotion();
  // Words were taken back.
  if (step > total) setStep(total);
  const writing = step < total && !reduced;
  useEffect(() => {
    if (!writing) return;
    const timer = setInterval(() => setStep((now) => nextStep(now, total)), WRITE_EVERY_MS);
    return () => clearInterval(timer);
  }, [writing, total]);
  return { parts: writing ? writtenSoFar(parts, step) : parts, writing };
}
