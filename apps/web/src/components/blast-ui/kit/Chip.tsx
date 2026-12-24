"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import clsx from "clsx";
import { useState, type ComponentPropsWithRef, type ReactNode } from "react";

type ChipLook = {
  /** `.num`: tabular figures, for amounts and counts. */
  num?: boolean;
  /** `.in-glass`: the darker well for a chip on a glass bar. */
  inGlass?: boolean;
};

function chipClasses(
  { num = false, inGlass = false }: ChipLook,
  className?: string,
) {
  return clsx("k-chip", num && "num", inGlass && "in-glass", className);
}

export type ChipProps = Omit<ComponentPropsWithRef<"button">, "style"> &
  ChipLook & {
    /**
     * A toggle chip (a lane filter, Notify) passes its state here and gets
     * `aria-pressed`; leave it out for a plain chip action (the bottom bar's
     * Quick buy amount).
     */
    pressed?: boolean;
  };

/** The board's pill chip (`.k-chip`): a small action or an on/off filter. */
export function Chip({
  num,
  inGlass,
  pressed,
  className,
  type = "button",
  ...props
}: ChipProps) {
  return (
    <button
      {...props}
      aria-pressed={pressed}
      className={chipClasses({ num, inGlass }, className)}
      type={type}
    />
  );
}

export type ChipOption<V extends string> = Readonly<{
  value: V;
  label: ReactNode;
  /** The name when the label alone is not enough (an amount, a short code). */
  "aria-label"?: string;
  disabled?: boolean;
}>;

type AccessibleName = { "aria-label": string } | { "aria-labelledby": string };

export type ChipGroupProps<V extends string> = ChipLook &
  AccessibleName & {
    options: readonly ChipOption<V>[];
    value?: V;
    /** Uncontrolled first selection; the first option when left out. */
    defaultValue?: V;
    onValueChange?: (value: V) => void;
    /** The row's layout (flex, wrap, gap): the kit gives chips no container. */
    className?: string;
  };

/**
 * One choice from a row of chips (`role="radiogroup"` of `.k-chip`
 * `role="radio"`), such as Sort or a coin scope. Base UI gives the radio
 * semantics and arrow keys.
 */
export function ChipGroup<V extends string>({
  options,
  value,
  defaultValue,
  onValueChange,
  num,
  inGlass,
  className,
  ...props
}: ChipGroupProps<V>) {
  const [own, setOwn] = useState<V | undefined>(
    defaultValue ?? options[0]?.value,
  );
  return (
    <RadioGroup
      {...props}
      className={className}
      onValueChange={(next) => {
        if (value === undefined) setOwn(next as V);
        onValueChange?.(next as V);
      }}
      value={value ?? own}
    >
      {options.map((option) => (
        <Radio.Root
          aria-label={option["aria-label"]}
          className={chipClasses({ num, inGlass })}
          disabled={option.disabled}
          key={option.value}
          nativeButton
          render={<button type="button" />}
          value={option.value}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
