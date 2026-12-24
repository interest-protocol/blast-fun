"use client";

import { useLayoutEffect } from "react";

import { installMotionMode } from "#web/components/ui-libraries/motion-mode.ts";

/** Applies the saved animation setting (Full, Subtle or Off) to the frame, as the app shell does. */
export function MotionModeBoot() {
  useLayoutEffect(installMotionMode, []);
  return null;
}
