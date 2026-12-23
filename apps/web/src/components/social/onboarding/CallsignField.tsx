"use client";

import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import clsx from "clsx";

import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { CALLSIGN_MAX_LENGTH, callsignMessage, type CallsignCheck, type CallsignMessage } from "./onboarding-flow";
import styles from "./Onboarding.module.css";

/** What the line says: nothing about the call sign you already have, and what happens to its links once it changes. */
function fieldMessage(check: CallsignCheck, changed: boolean): CallsignMessage {
  if (!changed) return { text: "", tone: "muted" };
  const message = callsignMessage(check);
  return message.tone === "ok" ? { ...message, text: "Available. Your old links still work." } : message;
}

export function CallsignField({ value, check, changed, disabled = false, onChange }: Readonly<{
  value: string;
  check: CallsignCheck;
  /** Whether it differs from the saved call sign. */
  changed: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}>) {
  const message = fieldMessage(check, changed);
  return (
    <div className={styles.field}>
      <label htmlFor="blast-callsign">Call sign</label>
      <FieldBox element="div">
        <span aria-hidden="true" className={styles.pre}>@</span>
        <FieldBoxInput aria-describedby="blast-callsign-message" aria-invalid={message.tone === "bad" || undefined}
          autoCapitalize="off" autoComplete="off" id="blast-callsign" maxLength={CALLSIGN_MAX_LENGTH}
          onChange={(event) => onChange(event.target.value)} readOnly={disabled} spellCheck={false} value={value} />
        <span className={styles.status}>{check.status === "checking" ? <span aria-hidden="true" className={styles.spin} /> : null}</span>
      </FieldBox>
      <span aria-live="polite" className={clsx(styles.msg, message.tone === "ok" && styles.ok, message.tone === "bad" && styles.bad)} id="blast-callsign-message">
        {message.tone === "ok" ? <CheckIcon /> : null}{changed && check.status === "checking" ? <SkeletonLine label={message.text} status={false} /> : message.text}
      </span>
    </div>
  );
}
