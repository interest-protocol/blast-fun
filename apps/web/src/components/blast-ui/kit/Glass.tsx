"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import clsx from "clsx";

export type GlassProps = Omit<useRender.ComponentProps<"div">, "style"> & {
  /**
   * `thin` (`.k-glass`, 24 px blur): bars that sit on the page, such as the
   * phone header dock and tab bar. `thick` (`.k-glass-thick`, 40 px blur):
   * layers above the page, such as sheets, popovers and toasts.
   */
  weight?: "thin" | "thick";
  /** `.is-solid`: the raised colour without blur, for a layer over busy content (desktop popovers and dialogs). */
  solid?: boolean;
  /** `.k-dock`: a 48 px rounded bar of controls (`lg`: 60 px). */
  dock?: "md" | "lg";
};

/**
 * The board's glass material. It renders a `div` unless `render` gives
 * another element (`<nav />`, `<footer />`), so a bar keeps its landmark
 * without a second wrapper. Layout (position, gaps) comes from the caller's
 * `className`; the material, shadow and radius come from the kit.
 */
export function Glass({
  weight = "thin",
  solid = false,
  dock,
  render,
  className,
  ...props
}: GlassProps) {
  return useRender({
    defaultTagName: "div",
    render,
    props: mergeProps<"div">(
      {
        className: clsx(
          weight === "thick" ? "k-glass-thick" : "k-glass",
          solid && "is-solid",
          dock && "k-dock",
          dock === "lg" && "lg",
          className,
        ),
      },
      props,
    ),
  });
}
