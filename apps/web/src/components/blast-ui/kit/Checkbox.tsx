"use client";

import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import type { ComponentPropsWithRef } from "react";
import styles from "../Controls.module.css";
import clsx from "clsx";
import type { ChangeEvent, ReactNode } from "react";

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
     * platform checkbox tinted pink.
     */
    look?: "box" | "native";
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
        <input
          checked={checked}
          defaultChecked={defaultChecked}
          disabled={disabled}
          name={name}
          onChange={(event: ChangeEvent<HTMLInputElement>) => onCheckedChange?.(event.target.checked)}
          type="checkbox"
        />
        <span>{children}</span>
      </label>
    );
  }
  return (
    <BaseCheckbox.Root
      checked={checked}
      className={clsx("flt-ck", className)}
      defaultChecked={defaultChecked}
      disabled={disabled}
      name={name}
      nativeButton
      onCheckedChange={(next) => onCheckedChange?.(next)}
      render={<button type="button" />}
    >
      <i aria-hidden="true">
        <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" viewBox="0 0 24 24">
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      </i>
      {children}
    </BaseCheckbox.Root>
  );
}

/** A native checkbox inside a `<label>`; checked is ink (System board). */
export function CheckboxInput({ className, ...props }: Omit<ComponentPropsWithRef<"input">, "type" | "style">) {
  return <input {...props} type="checkbox" data-ui-checkbox="" className={clsx(styles.checkbox, className)} />;
}
