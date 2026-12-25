"use client";

import { CheckIcon } from "../Icons.tsx";
import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { CheckboxInput } from "./CheckboxInput.tsx";
export { CheckboxInput };
import clsx from "clsx";
import type { ChangeEvent, ReactNode } from "react";

import styles from "./Checkbox.module.css";

type CheckboxBase = Readonly<{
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

export type CheckboxProps = CheckboxBase &
  Readonly<{
    /**
     * `box` (the default): the phone sheet's row (`button.flt-ck`), a 22 px rounded box that
     * fills pink with a white check. `native`: the desktop popover's row (`label.lane-ck`), the
     * platform checkbox tinted pink. `row`: a line of a list to pick from, ticked with a press
     * anywhere on it; the tick is ink, so the pink button stays the only pink.
     */
    look?: "box" | "native" | "row";
  }>;

/**
 * The board's tick-to-include filter (Known dev). `box` is Base UI's checkbox on a native
 * `button` (`role="checkbox"`, Space toggles it); its form input sits beside it, out of layout.
 * `native` is a real `input type="checkbox"` inside its label, as the desktop board draws it.
 */
export function Checkbox({ look = "box", checked, defaultChecked, onCheckedChange, disabled, name, className, children }: CheckboxProps) {
  if (look === "native") {
    return (
      <label className={clsx("lane-ck", className)}>
        <CheckboxInput
          checked={checked}
          defaultChecked={defaultChecked}
          disabled={disabled}
          name={name}
          onChange={(event: ChangeEvent<HTMLInputElement>) => onCheckedChange?.(event.target.checked)}
          look="native"
        />
        <span>{children}</span>
      </label>
    );
  }
  return (
    <BaseCheckbox.Root
      checked={checked}
      className={clsx(look === "row" ? styles.row : "flt-ck", className)}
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
