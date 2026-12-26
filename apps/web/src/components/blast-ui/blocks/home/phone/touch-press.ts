import type { DOMAttributes, PointerEvent } from "react";

function clearTouchPress(event: PointerEvent<HTMLElement>) {
  if (event.pointerType === "touch" && event.isPrimary) {
    event.currentTarget.removeAttribute("data-touch-pressed");
  }
}

// Some touch browsers defer :active while deciding whether the gesture is a scroll.
export const touchPress = {
  onPointerDown(event: PointerEvent<HTMLElement>) {
    const control = event.currentTarget;
    if (event.pointerType === "touch" && event.isPrimary && !control.matches(':disabled,[aria-disabled="true"]')) {
      control.setAttribute("data-touch-pressed", "");
    }
  },
  onPointerUp: clearTouchPress,
  onPointerCancel: clearTouchPress,
  onLostPointerCapture: clearTouchPress,
} satisfies DOMAttributes<HTMLElement>;
