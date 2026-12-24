/** The key that opens the board, and leaves it again. No other shortcut can take it: people can only pick letters, digits and a few signs. */
export const BOARD_KEY = "*";

/** The key alone, pressed once. A field that is typed in is the caller's to check. */
export function boardKey({ key, repeat, isComposing, ctrlKey, metaKey, altKey, defaultPrevented }: KeyboardEvent): boolean {
  return key === BOARD_KEY && !(repeat || isComposing || ctrlKey || metaKey || altKey || defaultPrevented);
}
