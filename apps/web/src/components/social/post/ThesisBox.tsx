"use client";

import { useId, type KeyboardEvent, type ReactNode, type Ref } from "react";
import clsx from "clsx";
import { WHY_MAX_CODE_POINTS, validateWhy, whyLength, type WhyTextRefusal } from "@blast/core/modules/social/whys/validate.ts";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { FieldGroup, TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { isComposing } from "#web/lib/ime-enter.ts";
import { WHY_TEXT_MESSAGES } from "./why-client.ts";
import styles from "./ThesisBox.module.css";

/**
 * The one box a thesis is written in: on a coin, on your own trade and on a presale commitment. The same card, the same
 * field and the same rules; each place brings its head and what its button does.
 */
export function ThesisCard({ head, open = false, children }: Readonly<{
  head: ReactNode;
  /** The head has the writer's picture, so the row starts under their name. */
  open?: boolean;
  children: ReactNode;
}>) {
  return (
    <FieldGroup className={clsx(styles.card, open && styles.open)} variant="amount">
      <div className={styles.head}>{head}</div>
      <div className={styles.row}>{children}</div>
    </FieldGroup>
  );
}

/** The card's own title, or its writer's name. */
export function ThesisCardTitle({ children }: Readonly<{ children: ReactNode }>) {
  return <b className={styles.title}>{children}</b>;
}

/** The words as they can be posted, or why they can't. Nothing typed yet is neither. */
export function checkThesis(text: string): Readonly<{ text: string | null; problem: WhyTextRefusal | null }> {
  if (text.trim() === "") return { text: null, problem: null };
  const checked = validateWhy(text);
  return checked.ok ? { text: checked.text, problem: null } : { text: null, problem: checked.code };
}

/** Why words can't be posted, on Post itself; short enough that Post never changes size. */
const STOPPED: Readonly<Record<WhyTextRefusal, string>> = { why_has_link: "No links", why_too_long: "Too long", why_invalid: "One line", why_empty: "Post" };
export const postLabel = (problem: WhyTextRefusal | null) => (problem ? STOPPED[problem] : "Post");

/** From here on the count shows. */
const COUNT_FROM = WHY_MAX_CODE_POINTS - 40;

/** The words, with one line kept under them for a failure or the count, beside the button that posts them. */
export function ThesisField({ text, onText, label, placeholder, describedBy, disabled, failure = null, onSubmit, onEscape, action, fieldId, fieldRef }: Readonly<{
  text: string;
  onText: (text: string) => void;
  label: string;
  placeholder: string;
  describedBy?: string;
  disabled?: boolean;
  /** What stopped the post. */
  failure?: string | null;
  onSubmit?: () => void;
  onEscape?: () => void;
  /** The button beside the words, which says what stops them. Without one the line under them does. */
  action?: ReactNode;
  fieldId?: string;
  fieldRef?: Ref<HTMLTextAreaElement>;
}>) {
  const said = useId();
  const { problem } = checkThesis(text);
  const stopped = problem && WHY_TEXT_MESSAGES[problem];
  const line = failure ?? (action ? null : stopped);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      onSubmit?.();
    } else if (event.key === "Escape" && onEscape) {
      event.preventDefault();
      onEscape();
    }
  }

  return (
    <div className={styles.write}>
      {/* The label makes the line under the words part of the field's touch target. */}
      <label className={styles.words}>
        <TextArea aria-describedby={describedBy ? `${describedBy} ${said}` : said} aria-invalid={problem || failure ? true : undefined} aria-label={label}
          // Four times the limit, so a long paste is counted and refused, never clipped.
          className={styles.field} disabled={disabled} id={fieldId} maxLength={WHY_MAX_CODE_POINTS * 4} placeholder={placeholder} ref={fieldRef} resize="none" rows={1} value={text}
          onChange={(event) => onText(event.target.value)} onKeyDown={onKeyDown} />
        <span className={styles.line}>
          <span className={line ? styles.failure : "sr-only"} aria-live="polite" id={said}>{line ? <DiagnosticText message={line} /> : stopped}</span>
          {line ? null : <Counter text={text} />}
        </span>
      </label>
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}

function Counter({ text }: Readonly<{ text: string }>) {
  const length = whyLength(text.normalize("NFC").trim());
  return length < COUNT_FROM ? null : <span className={styles.counter} aria-live="off" data-over={length > WHY_MAX_CODE_POINTS || undefined}>{length}/{WHY_MAX_CODE_POINTS}</span>;
}
