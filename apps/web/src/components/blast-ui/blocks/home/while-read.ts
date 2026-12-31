import type { FocusEvent, PointerEvent } from "react";

/** Says when the reader is on a live list, by mouse or by keyboard, so that nothing moves under them meanwhile. */
export const whileRead = (onHold: (held: boolean) => void) => ({
  onBlur: (event: FocusEvent) => { if (!event.currentTarget.contains(event.relatedTarget)) onHold(false); },
  onFocus: (event: FocusEvent) => { if (event.target.matches(":focus-visible")) onHold(true); },
  onPointerEnter: (event: PointerEvent) => { if (event.pointerType === "mouse") onHold(true); },
  onPointerLeave: (event: PointerEvent) => { if (!event.currentTarget.contains(document.activeElement)) onHold(false); },
});
