import type { KeyboardEvent } from "react";

type Key = Pick<KeyboardEvent, "nativeEvent">;

/**
 * True while an input method is still confirming a character, so no key acts yet.
 * `keyCode` is deprecated, but Safari reports `isComposing` as already false on the confirming Enter keydown
 * while still sending 229; the guide pairs the two (modern-web-guidance: ime-safe-enter-submit).
 */
export function isComposing({ nativeEvent }: Key): boolean {
  return nativeEvent.isComposing || nativeEvent.keyCode === 229;
}

/** True for an Enter keydown that should act. */
export function isEnterSubmit(event: Key & Pick<KeyboardEvent, "key">): boolean {
  return event.key === "Enter" && !isComposing(event);
}
