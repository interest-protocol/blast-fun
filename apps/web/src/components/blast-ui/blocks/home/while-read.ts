import type { FocusEvent, PointerEvent, TouchEvent } from "react";

/** What keeps a phone's reader on a list: a finger on the glass or the keyboard inside. */
export type PhoneHold = Readonly<{ finger?: boolean; focus?: boolean }>;

/**
 * The same on a phone, where lifting the finger is no sign of having read: whoever holds the list says when it lets go.
 * Touches and not pointers: a pointer is over once the page starts to scroll, with the finger still down.
 */
export const whileTouched = (onHold: (change: PhoneHold) => void) => {
  // A finger still down beside the list does not count: nobody would hear it lift.
  const lifted = ({ currentTarget, touches }: TouchEvent) => onHold({ finger: Array.from(touches).some(({ target }) => currentTarget.contains(target as Node)) });
  return {
    onBlur: (event: FocusEvent) => { if (!event.currentTarget.contains(event.relatedTarget)) onHold({ focus: false }); },
    onFocus: (event: FocusEvent) => { if (event.target.matches(":focus-visible")) onHold({ focus: true }); },
    onTouchCancel: lifted,
    onTouchEnd: lifted,
    onTouchStart: () => onHold({ finger: true }),
  };
};

/** Says when the reader is on a live list, by mouse or by keyboard, so that nothing moves under them meanwhile. */
export const whileRead = (onHold: (held: boolean) => void) => ({
  onBlur: (event: FocusEvent) => { if (!event.currentTarget.contains(event.relatedTarget)) onHold(false); },
  onFocus: (event: FocusEvent) => { if (event.target.matches(":focus-visible")) onHold(true); },
  onPointerEnter: (event: PointerEvent) => { if (event.pointerType === "mouse") onHold(true); },
  onPointerLeave: (event: PointerEvent) => { if (!event.currentTarget.contains(document.activeElement)) onHold(false); },
});
