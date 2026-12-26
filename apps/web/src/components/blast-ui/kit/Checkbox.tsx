"use client";

import { CheckIcon } from "../Icons.tsx";
import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import clsx from "clsx";
import type { ReactNode } from "react";

import styles from "./Checkbox.module.css";

/** The chart's own menu ticks with the small native input. */
export { CheckboxInput } from "./CheckboxInput.tsx";

export type CheckboxProps = Readonly<{
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  name?: string;
  /** Layout only. */
  className?: string;
  /** The visible words after the box, which also name it ("Known dev"). */
  children: ReactNode;
}>;

/**
 * Tick to include: a line ticked with a press anywhere on it. The tick is ink, so the pink button stays
 * the only pink. Something that turns on at once is a `Switch`; one choice out of a few is a `Seg`.
 */
export function Checkbox({ checked, defaultChecked, onCheckedChange, disabled, name, className, children }: CheckboxProps) {
  return (
    <BaseCheckbox.Root
      checked={checked}
      className={clsx(styles.row, className)}
      defaultChecked={defaultChecked}
      disabled={disabled}
      name={name}
      nativeButton
      onCheckedChange={(next) => onCheckedChange?.(next)}
      render={<button type="button" />}
    >
      <i aria-hidden="true">
        <CheckIcon strokeWidth={2.6} />
      </i>
      {children}
    </BaseCheckbox.Root>
  );
}
