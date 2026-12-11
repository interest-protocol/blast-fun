"use client";

import { useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { KitButton } from "./KitButton.tsx";
import { kitToast } from "./kit-toast.tsx";
import { fillField, pasteHint, pasteSupport, readClipboard } from "./paste-text.ts";
import styles from "./PasteChip.module.css";

export type PasteChipProps = Readonly<{
  /** The field it fills, right before it in the same frame (`FieldBox element="div"` or a `FieldGroup`). */
  target: RefObject<HTMLInputElement | null>;
  /** The field's current text: the chip shows only while it is empty. */
  value: string;
  /** The field cannot take text now (read-only while a send counts down, or disabled). */
  disabled?: boolean;
  /** `sm` 36 px for the 44 to 48 px fields (the default); `xs` 32 px for a 40 px field. Touch gets 44 px either way. */
  size?: "xs" | "sm";
}>;

/**
 * "Paste" inside a field where pasting is the normal way in (an address, a coin type): one tap
 * instead of a long-press. Shown while the field is empty and editable, in a browser that can read
 * the clipboard; gone once the field has text. A press reads the clipboard, fills the field through
 * its own change handler and leaves focus in it. When the read gives nothing (refused, dismissed,
 * empty), the field takes focus and a toast names the platform's own paste.
 *
 * It follows the field in the tab order. A pointer press never takes focus from the field, so a
 * phone keyboard that is up stays up.
 */
export function PasteChip({ target, value, disabled = false, size = "sm" }: PasteChipProps) {
  const supported = useSyncExternalStore(pasteSupport.subscribe, pasteSupport.snapshot, pasteSupport.serverSnapshot);
  const [said, setSaid] = useState("");
  const pending = useRef(false);
  const show = supported && value === "" && !disabled;

  async function paste() {
    if (pending.current) return;
    pending.current = true;
    // The read starts inside the press, before any await, as Safari requires.
    const text = await readClipboard();
    pending.current = false;
    const input = target.current;
    if (!input?.isConnected) return;
    input.focus({ preventScroll: true });
    if (text === null || input.readOnly || input.disabled) {
      kitToast({ tone: "neutral", text: pasteHint(window.matchMedia("(pointer: coarse)").matches, /Mac|iPhone|iPad/.test(navigator.userAgent)) });
      return;
    }
    fillField(input, text);
    // VoiceOver skips a repeat of the last message, so a second paste adds a no-break space.
    setSaid((last) => (last === "Pasted" ? "Pasted " : "Pasted"));
  }

  return (
    <>
      {show ? (
        <KitButton className={styles.chip} onClick={() => void paste()} onMouseDown={(event) => event.preventDefault()} size={size}>
          Paste
        </KitButton>
      ) : null}
      {/* Outside the chip, which goes as the field fills. */}
      <span className={styles.status} role="status">{said}</span>
    </>
  );
}
