"use client";

import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { Ref } from "react";
import clsx from "clsx";
import styles from "./Switch.module.css";

type AccessibleName = { "aria-label": string } | { "aria-labelledby": string };

export type SwitchProps = Omit<
  BaseSwitch.Root.Props,
  "className" | "style" | "render" | "nativeButton" | "children"
> &
  AccessibleName & {
    ref?: Ref<HTMLButtonElement>;
    /** `md` 56 x 32 (sheets and popovers), `sm` 44 x 26 (the desktop bottom bar), `xs` 32 x 20 (the chart's menus, many rows close together). */
    size?: "md" | "sm" | "xs";
    /** Saving the change: the knob shows the kit ring and presses wait (`aria-busy`). */
    busy?: boolean;
    /** Layout only. */
    className?: string;
  };

/**
 * The board's on/off control (`.k-sw`): a native `button` with
 * `role="switch"` from Base UI, named by a sibling label (`aria-labelledby`)
 * or `aria-label`. The kit draws it from `aria-checked`; Base UI's form
 * input sits beside it, out of layout.
 */
export function Switch({
  size = "md",
  busy = false,
  className,
  readOnly,
  ...props
}: SwitchProps) {
  return (
    <BaseSwitch.Root
      {...props}
      aria-busy={busy || undefined}
      className={clsx("k-sw", size === "sm" ? "sm" : size === "xs" && styles.xs, className)}
      data-kit=""
      nativeButton
      readOnly={busy || readOnly}
      render={<button type="button" />}
    >
      <BaseSwitch.Thumb className="k-th" />
    </BaseSwitch.Root>
  );
}
