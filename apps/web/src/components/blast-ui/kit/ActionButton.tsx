"use client";

import type { ComponentPropsWithRef, MouseEvent } from "react";

/** Kit internals. All action variants share the same native form, focus and activation rules. */
export function ActionButton({
  "aria-busy": busy, disabled = false, focusableDisabled = false,
  onUnavailablePress, onClickCapture, onKeyDownCapture, ...props
}: Omit<ComponentPropsWithRef<"button">, "style"> & { focusableDisabled?: boolean; onUnavailablePress?: (event: MouseEvent<HTMLButtonElement>) => void }) {
  const unavailable = disabled || props["aria-disabled"] === true || props["aria-disabled"] === "true" || busy === true || busy === "true";
  return <button
    {...props}
    type={props.type ?? "button"}
    disabled={unavailable && !focusableDisabled}
    aria-disabled={unavailable || undefined}
    aria-busy={busy}
    onClickCapture={event => {
      if (unavailable) {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled && busy !== true && busy !== "true") onUnavailablePress?.(event);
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
