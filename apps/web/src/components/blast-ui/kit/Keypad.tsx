"use client";

import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef, type PointerEvent, type MouseEvent, type ReactNode, type RefObject } from "react";

import { ButtonBase } from "../ButtonBase.tsx";
import { BackspaceIcon } from "../Icons.tsx";
import { clearField, eraseKey, KEYPAD_FIELD, keypadTarget, typeKey, type KeypadKey } from "./keypad-field.ts";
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
export function Keypad({ form, types, disabled = false, className }: Readonly<{
  /** The box whose number fields it types in. Null while nothing may be typed: a key that goes down then does nothing, whenever it lifts. */
  form: () => Element | null;
  /** What is typed, such as "buy" and the coin that pays. A form can keep its field and change this, and then a key that is still down types nothing. */
  types?: string;
  disabled?: boolean;
  className?: string;
}>) {
  const downRef = useRef<Down | null>(null);
  const lastRef = useRef<Element | null>(null);
  useEffect(() => {
    const onFocus = ({ target }: FocusEvent) => { if (target instanceof Element && target.matches(KEYPAD_FIELD)) lastRef.current = target; };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);
  // Before the browser can send the lift.
  useLayoutEffect(() => { downRef.current?.drop(); }, [types]);
  const target = () => keypadTarget(form(), lastRef.current);
  // The keys leave the focus, and so the caret, in the field.
  return <div aria-label="Number pad" className={clsx(styles.keypad, className)} data-keypad-keys="" onMouseDown={(event) => event.preventDefault()} role="group">
    {KEYS.map((key) => <Key disabled={disabled} downRef={downRef} key={key} target={target} label={key === "." ? "Decimal point" : undefined} onPress={(field) => typeKey(field, key)}>{key}</Key>)}
    <Key disabled={disabled} downRef={downRef} target={target} label="Delete" onHold={clearField} onPress={eraseKey}><BackspaceIcon /></Key>
  </div>;
}

/** What a key does to the field it types in. */
type Act = (field: HTMLInputElement) => void;

/** The key a finger is on, what types it, and what lets go of it without typing. */
type Down = Readonly<{ id: number; type: () => void; drop: () => void }>;

/**
 * One key. Two thumbs can be down at once, and the browser only clicks for the first, so a key answers its own
 * finger as it lifts, or as the next finger lands (`downRef`): digits come in the order they were pressed. Only a second
 * finger does that. A first one landing means that the finger before it is gone and its lift was never seen, so that
 * key is dropped. It types in the field that was in use when it went down (`target`), or nowhere: another field may
 * have the focus by the time it lifts. A click counts where no finger was seen: a keyboard's or a screen reader's.
 */
function Key({ label, disabled, downRef, target, onPress, onHold, children }: Readonly<{ label?: string; disabled: boolean; downRef: RefObject<Down | null>; target: () => HTMLInputElement | null; onPress: Act; onHold?: Act; children: ReactNode }>) {
  const press = useRef<Readonly<{ id: number; x: number; y: number; field: HTMLInputElement }> | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const answered = useRef(false);
  const end = () => {
    if (press.current !== null && downRef.current?.id === press.current.id) downRef.current = null;
    press.current = null;
    clearTimeout(hold.current);
  };
  useEffect(() => () => clearTimeout(hold.current), []);

  /** The press is over, and does this to the field it began in. */
  function finish(act: Act = onPress) {
    const field = press.current?.field;
    end();
    answered.current = true;
    if (field && target() === field) act(field);
  }
  /** Off the key with the press still on, or the press no longer counts: its lift and its click type nothing. */
  function leave(pointerId: number) {
    if (press.current?.id !== pointerId) return;
    end();
    answered.current = true;
  }
  function onPointerDown({ pointerId, isPrimary, button, clientX, clientY }: PointerEvent) {
    if (disabled || button !== 0) return;
    clearTimeout(hold.current);
    const field = target();
    answered.current = field === null;
    if (field === null) return;
    const before = downRef.current;
    const settle = isPrimary || before?.id === pointerId ? before?.drop : before?.type;
    settle?.();
    press.current = { id: pointerId, x: clientX, y: clientY, field };
    downRef.current = { id: pointerId, type: finish, drop: () => leave(pointerId) };
    if (onHold) hold.current = setTimeout(() => finish(onHold), HOLD_MS);
  }
  function onPointerMove({ pointerId, clientX, clientY }: PointerEvent) {
    const began = press.current;
    if (began && Math.hypot(clientX - began.x, clientY - began.y) >= SLIP_PX) leave(pointerId);
  }
  function onPointerUp({ pointerId }: PointerEvent) {
    if (press.current?.id === pointerId) finish();
  }
  function onClick({ detail }: MouseEvent) {
    const done = detail > 0 && answered.current;
    answered.current = false;
    const field = done ? null : target();
    if (field) onPress(field);
  }
  return <ButtonBase aria-label={label} className={styles.key} disabled={disabled} onClick={onClick} onPointerCancel={({ pointerId }) => leave(pointerId)} onPointerDown={onPointerDown} onLostPointerCapture={({ pointerId }) => leave(pointerId)} onPointerLeave={({ pointerId }) => leave(pointerId)} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
    {children}
  </ButtonBase>;
}
