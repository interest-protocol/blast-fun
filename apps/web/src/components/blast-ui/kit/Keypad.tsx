"use client";

import clsx from "clsx";
import { useEffect, useRef, type PointerEvent, type MouseEvent, type ReactNode, type RefObject } from "react";

import { ButtonBase } from "../ButtonBase.tsx";
import { BackspaceIcon } from "../Icons.tsx";
import { clearField, eraseKey, keypadTarget, typeKey, type KeypadKey } from "./keypad-field.ts";
import styles from "./Keypad.module.css";

const KEYS: readonly KeypadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0"];
/** A finger that moved further pulls the sheet. */
const SLIP_PX = 10;
/** Backspace held this long clears the field. */
const HOLD_MS = 500;

/**
 * A number pad of the app's own, for a form that must keep the rest of the page in view: the phone's keyboard would
 * cover it. It types in the field in use, else in the form's first number field (`form`), through the field's own
 * handlers, and never takes the focus. Fields join it by standing inside a `KeypadContext`.
 */
export function Keypad({ form, disabled = false, className }: Readonly<{
  /** The box whose number fields it types in. Null while nothing may be typed: a key that goes down then does nothing, whenever it lifts. */
  form: () => Element | null;
  disabled?: boolean;
  className?: string;
}>) {
  const type = (act: (field: HTMLInputElement) => void) => {
    const field = keypadTarget(form());
    if (field) act(field);
  };
  const ready = () => form() !== null;
  const downRef = useRef<Down | null>(null);
  // The keys leave the focus, and so the caret, in the field.
  return <div aria-label="Number pad" className={clsx(styles.keypad, className)} data-keypad-keys="" onMouseDown={(event) => event.preventDefault()} role="group">
    {KEYS.map((key) => <Key disabled={disabled} downRef={downRef} key={key} ready={ready} label={key === "." ? "Decimal point" : undefined} onPress={() => type((field) => typeKey(field, key))}>{key}</Key>)}
    <Key disabled={disabled} downRef={downRef} ready={ready} label="Delete" onHold={() => type(clearField)} onPress={() => type(eraseKey)}><BackspaceIcon /></Key>
  </div>;
}

/** The key a finger is on, and what types it. */
type Down = Readonly<{ id: number; type: () => void }>;

/**
 * One key. Two thumbs can be down at once, and the browser only clicks for the first, so a key answers its own
 * finger as it lifts, or as the next finger lands (`downRef`): digits come in the order they were pressed. A click
 * counts where no finger was seen: a keyboard's or a screen reader's.
 */
function Key({ label, disabled, downRef, ready, onPress, onHold, children }: Readonly<{ label?: string; disabled: boolean; downRef: RefObject<Down | null>; ready: () => boolean; onPress: () => void; onHold?: () => void; children: ReactNode }>) {
  const press = useRef<Readonly<{ id: number; x: number; y: number }> | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const answered = useRef(false);
  const end = () => {
    if (press.current !== null && downRef.current?.id === press.current.id) downRef.current = null;
    press.current = null;
    clearTimeout(hold.current);
  };
  useEffect(() => () => clearTimeout(hold.current), []);

  function finish() {
    end();
    answered.current = true;
    onPress();
  }
  function onPointerDown({ pointerId, button, clientX, clientY }: PointerEvent) {
    if (disabled || button !== 0) return;
    clearTimeout(hold.current);
    answered.current = !ready();
    if (answered.current) return;
    downRef.current?.type();
    press.current = { id: pointerId, x: clientX, y: clientY };
    downRef.current = { id: pointerId, type: finish };
    if (onHold) hold.current = setTimeout(() => {
      if (press.current === null) return;
      end();
      answered.current = true;
      onHold();
    }, HOLD_MS);
  }
  function onPointerMove({ pointerId, clientX, clientY }: PointerEvent) {
    const began = press.current;
    if (began?.id !== pointerId || Math.hypot(clientX - began.x, clientY - began.y) < SLIP_PX) return;
    end();
    answered.current = true;
  }
  function onPointerUp({ pointerId }: PointerEvent) {
    if (press.current?.id === pointerId) finish();
  }
  function onClick({ detail }: MouseEvent) {
    const done = detail > 0 && answered.current;
    answered.current = false;
    if (!done) onPress();
  }
  return <ButtonBase aria-label={label} className={styles.key} disabled={disabled} onClick={onClick} onPointerCancel={end} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
    {children}
  </ButtonBase>;
}
