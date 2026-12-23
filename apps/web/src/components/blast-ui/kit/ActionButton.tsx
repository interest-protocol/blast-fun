"use client";

import type { ComponentPropsWithRef, MouseEvent } from "react";

export type ActionButtonPresses = {
  /** Every click that does nothing because the button is off or busy. Only to keep track of them. */
  onOffClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Optional explanation, e.g. focus the first incomplete field. Never submits. */
  onUnavailablePress?: () => void;
};

/** Kit internals. All action variants share the same native form, focus and activation rules. */
export function ActionButton({
  "aria-busy": busy, disabled = false, focusableDisabled = false,
  onOffClick, onUnavailablePress, onClickCapture, onKeyDownCapture, ...props
}: Omit<ComponentPropsWithRef<"button">, "style"> & ActionButtonPresses & { focusableDisabled?: boolean }) {
  const unavailable = disabled || props["aria-disabled"] === true || props["aria-disabled"] === "true" || busy === true || busy === "true";
  return <button
    {...props}
    type={props.type ?? "button"}
    disabled={unavailable && !focusableDisabled}
    aria-disabled={unavailable || undefined}
    aria-busy={busy}
    onClickCapture={event => {
      if (unavailable) {
        onOffClick?.(event);
        event.preventDefault();
        event.stopPropagation();
        if (!disabled && busy !== true && busy !== "true") onUnavailablePress?.();
        return;
      }
      onClickCapture?.(event);
    }}
    onKeyDownCapture={event => {
      if (unavailable && !onUnavailablePress && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); return; }
      onKeyDownCapture?.(event);
    }}
  />;
}
