"use client";

import { useRef, useState } from "react";

import { FieldBox, FieldBoxInput } from "./Field.tsx";
import { Keypad } from "./Keypad.tsx";
import { KeypadContext } from "./keypad-field.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

/** Press the keys: they type into the field above, which never brings up the phone's own keyboard. */
export function KeypadExample({ disabled = false, still = () => false }: Readonly<{ disabled?: boolean; /** Nothing may be typed just now. */ still?: () => boolean }>) {
  const root = useRef<HTMLDivElement>(null);
  const [amount, setAmount] = useState("50");
  return <KeypadContext value>
    <div ref={root}>
      <FieldBox surface="toolbar"><FieldBoxInput aria-label="Amount" autoComplete="off" disabled={disabled} inputMode="decimal" placeholder="0" value={amount} {...decimalFieldProps(setAmount)} /></FieldBox>
      <Keypad disabled={disabled} form={() => (still() ? null : root.current)} />
    </div>
  </KeypadContext>;
}
