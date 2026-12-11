"use client";

import { useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { KitButton } from "./KitButton.tsx";
import { kitToast } from "./kit-toast.tsx";
import { fillField, pasteHint, pasteSupport, readClipboard } from "./paste-text.ts";
import styles from "./PasteChip.module.css";

/** Said when the clipboard holds no text: what to do next, not what went wrong. */
export const EMPTY_CLIPBOARD = "Copy first, then tap Paste";

/** This browser can paste from the chip right now (false on the server and until Chrome's permission answers). */
export function usePasteSupport(): boolean {
  return useSyncExternalStore(pasteSupport.subscribe, pasteSupport.snapshot, pasteSupport.serverSnapshot);
}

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
 * its own change handler and leaves focus in it.
 *
 * A refused read (the trader dismissed Safari's bubble or Chrome's prompt) just focuses the field
 * for a normal paste; a second refusal in a row (a browser that always refuses, such as an in-app
 * view) also names the platform's own paste, and an empty clipboard says what to do next. Text typed while a prompt was
 * up is never replaced. The chip follows the field in the tab order, and a pointer press never
 * takes focus from the field, so a phone keyboard that is up stays up.
 */
export function PasteChip({ target, value, disabled = false, size = "sm" }: PasteChipProps) {
  const supported = usePasteSupport();
  const [said, setSaid] = useState("");
  const refusals = useRef(0);
  if (!supported) return null;

  // Said in the field's own live region too: a toast's region sits outside a modal sheet, where VoiceOver may not read it.
  // Outside a sheet a hint may be read twice; better twice than not at all.
  // VoiceOver skips a repeat of the last message, so a repeat adds a no-break space.
  const say = (text: string) => setSaid((last) => (last === text ? `${text}\u00A0` : text));

  async function paste() {
    // The read starts inside the press, before any await, as Safari requires.
    const result = await readClipboard();
    const input = target.current;
    // Gone, or a send started meanwhile: nothing to fill and nowhere to send the trader.
    if (!input?.isConnected || input.readOnly || input.disabled) return;
    input.focus({ preventScroll: true });
    // Typed while Chrome's prompt was open: the trader's text wins.
    if (input.value !== "") return;
    if (result.kind === "refused") {
      refusals.current += 1;
      // One dismissal is a choice; a second in a row means this browser will not let the chip read.
      if (refusals.current > 1) {
        const hint = pasteHint(window.matchMedia("(pointer: coarse)").matches, /Mac|iPhone|iPad/.test(navigator.userAgent));
        kitToast({ tone: "neutral", text: hint });
        say(hint);
      }
      return;
    }
    refusals.current = 0;
    if (result.kind === "empty") {
      kitToast({ tone: "neutral", text: EMPTY_CLIPBOARD });
      say(EMPTY_CLIPBOARD);
      return;
    }
    fillField(input, result.text);
    say("Pasted");
  }

  return (
    <>
      {/* Before the chip, so the chip is the frame's last child and takes the kit's trailing inset. */}
      <span className={styles.status} role="status">{said}</span>
      {value === "" && !disabled ? (
        <KitButton className={styles.chip} onClick={() => void paste()} onMouseDown={(event) => event.preventDefault()} size={size}>
          Paste
        </KitButton>
      ) : null}
    </>
  );
}
