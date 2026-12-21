"use client";

import { FEEDBACK_MESSAGE_LIMIT, type FeedbackKind } from "@blast/core/web/contracts/feedback.ts";
import { useId, useRef, useState, type FormEvent } from "react";

import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { diagnosticMessage, responseError } from "#web/lib/errors.ts";
import { DiagnosticText } from "./DiagnosticText";
import styles from "./FeedbackSheet.module.css";
import { TextArea } from "./kit/FormFields.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { KitDialogHeader } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { Seg, type SegItem } from "./kit/Seg.tsx";
import { usePhoneLayout } from "./use-shell-prefs.ts";

const KINDS: readonly SegItem<FeedbackKind>[] = [
  { value: "feature_request", label: "Feature request" },
  { value: "feedback", label: "Feedback" },
];
const EMPTY_DRAFT: Readonly<{ kind: FeedbackKind; message: string; sent: boolean }> = {
  kind: "feature_request",
  message: "",
  sent: false,
};

export function FeedbackSheet({ open, onClose, finalFocus }: Pick<FeedbackViewProps, "open" | "onClose" | "finalFocus">) {
  const [wasOpen, setWasOpen] = useState(open);
  const submissionId = useRef<string | null>(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  // Keep the confirmation through exit, even if a quick reopen interrupts the animation.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && draft.sent) setDraft(EMPTY_DRAFT);
  }

  function clearAttempt() {
    submissionId.current = null;
    setError("");
  }

  async function submit(text: string) {
    setSending(true);
    setError("");
    try {
      const id = submissionId.current ?? crypto.randomUUID();
      submissionId.current = id;
      const response = await gatedFetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, kind: draft.kind, message: text }),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 204) {
        submissionId.current = null;
        setDraft({ ...EMPTY_DRAFT, sent: true });
      } else {
        const copy = response.status === 429
          ? "You’ve sent several messages. Wait a moment and try again."
          : "Your message couldn’t be sent. Try again.";
        const payload: unknown = await response.json().catch(() => null);
        setError(diagnosticMessage(copy, responseError(payload, response)));
      }
    } catch {
      setError(diagnosticMessage("Your message couldn’t be sent. Try again.", { code: "network_unavailable" }));
    }
    setSending(false);
  }

  return <FeedbackSheetView
    open={open}
    finalFocus={finalFocus}
    onClose={onClose}
    draft={draft}
    sending={sending}
    error={error}
    onEdit={(next) => { setDraft(next); clearAttempt(); }}
    onSend={submit}
  />;
}

type FeedbackViewProps = Readonly<{
  open: boolean;
  onClose: () => void;
  finalFocus?: React.RefObject<HTMLButtonElement | null>;
  draft: typeof EMPTY_DRAFT;
  sending: boolean;
  error: string;
  onEdit: (next: typeof EMPTY_DRAFT) => void;
  onSend: (text: string) => void;
}>;

export function FeedbackSheetView({ open, onClose, finalFocus, draft, sending, error, onEdit, onSend }: FeedbackViewProps) {
  const phone = usePhoneLayout();
  const messageId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const { kind, message, sent } = draft;
  const title = sent ? <span role="status">Thanks, we got it.</span> : "Send feedback";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const text = message.trim();
    if (!text) {
      field.current?.setCustomValidity("Write a short message.");
      field.current?.reportValidity();
      return;
    }
    onSend(text);
  }

  const body = sent ? (
    <KitButton ref={focusDone} block size="lg" variant="primary" onClick={onClose}>Done</KitButton>
  ) : (
    <form action="/api/feedback" method="post" aria-label="Send feedback" className={styles.form} onSubmit={submit}>
      <Seg
        aria-label="Message type"
        items={KINDS}
        value={kind}
        disabled={sending}
        onValueChange={(next) => onEdit({ ...draft, kind: next })}
        size={phone ? "md" : "lg"}
      />
      <div className={styles.field}>
        <div className={styles.caption}>
          <label htmlFor={messageId}>Message</label>
          <span id={`${messageId}-count`} className={styles.count}>{message.length} / {FEEDBACK_MESSAGE_LIMIT}</span>
        </div>
        <TextArea
          id={messageId}
          aria-describedby={`${messageId}-count`}
          name="message"
          ref={field}
          value={message}
          onChange={(event) => {
            event.currentTarget.setCustomValidity("");
            onEdit({ ...draft, message: event.currentTarget.value });
          }}
          placeholder={kind === "feature_request" ? "What would you like to see in Blast?" : "What would you like us to know?"}
          maxLength={FEEDBACK_MESSAGE_LIMIT}
          readOnly={sending}
          required
          rows={4}
        />
        {error ? <p className={styles.error} role="alert"><DiagnosticText message={error} /></p> : null}
      </div>
      <KitButton block loading={sending} loadingLabel="Sending feedback" size="lg" type="submit" variant="primary">
        Send
      </KitButton>
    </form>
  );

  return (
    <KitSheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <KitSheetPopup finalFocus={phone ? undefined : finalFocus} formLayout={phone ? "sheet" : "wideDialog"}>
        {phone ? <KitSheetHeader title={title} /> : <KitDialogHeader title={title} />}
        {body}
      </KitSheetPopup>
    </KitSheet>
  );
}

function focusDone(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true });
}
