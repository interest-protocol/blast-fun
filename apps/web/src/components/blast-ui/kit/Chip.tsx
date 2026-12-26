"use client";

import clsx from "clsx";
import type { ComponentPropsWithRef } from "react";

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

/** The board's pill chip (`.k-chip`): a small action or an on/off filter. One choice out of a few is a `Seg`. */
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
