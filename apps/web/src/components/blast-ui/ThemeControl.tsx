"use client";

import { useRef } from "react";

import { MODES, setMotionMode, useMotionMode } from "../ui-libraries/motion-mode";
import { THEME_SETTINGS, themeLabel } from "./prefs";
import { Seg } from "./kit/Seg.tsx";
import { applyTheme, useShellPrefs } from "./use-shell-prefs";

/**
 * Settings → Appearance → Theme (FEATURE-MAP §7, tokens.md §1): a segmented
 * `System · Light · Dark` control. Choosing one is remembered on this device
 * and reveals the new theme from the pressed button.
 */
export function ThemeControl() {
  const { theme } = useShellPrefs();
  return <Choice label="Theme" items={THEME_SETTINGS} current={theme} name={themeLabel} change={applyTheme} />;
}

export function AnimationControl() {
  const mode = useMotionMode();
  return <Choice label="Animations" items={MODES} current={mode} name={value => value} change={setMotionMode} />;
}

function Choice<T extends string>({ label, items, current, name, change }: {
  label: string; items: readonly T[]; current: T; name: (value: T) => string; change: (value: T, button?: Element) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  return <Seg aria-label={label} fit items={items.map(value => ({ value, label: name(value) }))} ref={row} value={current}
    onValueChange={value => change(value, row.current?.querySelectorAll('[role="radio"]')[items.indexOf(value)])} />;
}
