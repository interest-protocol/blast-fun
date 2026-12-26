/** Base UI normally waits a frame to focus. Handle keyboard entry during
 * initialFocus so the next keystroke already belongs to this field. */
export function focusForTyping(field: HTMLInputElement | null, select = false) {
  if (!field || field.disabled || field.readOnly) return true;
  field.focus({ preventScroll: true });
  if (select) field.select();
  return false;
}
