"use client";

import clsx from "clsx";
import { useId, useRef, type ChangeEvent, type RefObject } from "react";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FileField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import type { GuestDraftRestore, GuestDraftSnapshot } from "./guest-draft-storage.ts";
import { cx } from "./cx";
import styles from "./GuestDraftRecovery.module.css";

export function GuestDraftRecovery({
  restored,
  busy,
  error,
  unsavedDraft,
  separateDraft,
  onExport,
  onImport,
  onUse,
  onRetry,
  onKeepCurrent,
  onContinueSeparate,
  activeOperation = false,
  signedIn,
}: Readonly<{
  restored: GuestDraftRestore;
  busy: boolean;
  error: string | null;
  unsavedDraft: boolean;
  separateDraft: boolean;
  onExport: (raw: string, name: string) => void;
  onImport: (file: File) => Promise<void>;
  onUse: () => void;
  onRetry: () => void;
  onKeepCurrent?: () => void;
  onContinueSeparate?: () => void;
  activeOperation?: boolean;
  signedIn: boolean;
}>) {
  const inputId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const importFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void importAndRestoreFocus(file, onImport, heading);
  };
  const snapshot = restored.status === "storage_error" ? null : restored.snapshot;
  const recovered = restored.status === "canonical";
  const canImport = restored.status !== "acknowledged" && snapshot !== null && snapshot.canonicalRaw === null;
  const copy = recoveryCopy(restored);
  const main = (press: () => void, words: string, first: boolean) =>
    <KitButton block disabled={busy} onClick={press} size="xl" variant={first ? "primary" : "default"}>{words}</KitButton>;
  return (
    <section aria-labelledby={`${inputId}-title`} className={clsx(cx("card"), styles.recovery)} data-guest-recovery="">
      <h1 id={`${inputId}-title`} ref={heading} tabIndex={-1}>{copy.title}</h1>
      <p role={recovered ? "status" : undefined}>{copy.description}</p>
      {onContinueSeparate ? <p>All browser copies are kept. {signedIn ? "A new draft saves to your account, not in this browser." : "A new draft isn’t saved until you sign in."}</p> : null}
      {busy ? <LoadingIndicator label="Checking recovered draft" /> : null}
      {error ? <p className={styles.error} role="alert"><AlertCircleIcon /><span><DiagnosticText message={error} /></span></p> : null}
      <div className={styles.main}>
        {recovered ? <RecoveredDraftAction
          activeOperation={activeOperation} busy={busy} descriptionId={`${inputId}-adoption`} onUse={onUse}
          separateDraft={separateDraft} unsavedDraft={unsavedDraft}
        /> : null}
        {onKeepCurrent ? main(onKeepCurrent, "Keep my account draft", !recovered) : null}
        {onContinueSeparate ? main(onContinueSeparate, "Start a new draft", !recovered && !onKeepCurrent) : null}
      </div>
      <div className={styles.more}>
        <GuestDraftExports onExport={onExport} snapshot={snapshot} />
        {canImport ? <span className={styles.file}>
          <FileField accept="application/json,.json" disabled={busy} id={inputId} onChange={importFile} />
          <label className={styles.fileLabel} htmlFor={inputId}>Open a draft file</label>
        </span> : null}
        <KitButton disabled={busy} onClick={onRetry} size="sm">Check again</KitButton>
      </div>
    </section>
  );
}

async function importAndRestoreFocus(file: File, onImport: (file: File) => Promise<void>, heading: RefObject<HTMLHeadingElement | null>): Promise<void> {
  try {
    await onImport(file);
  } catch {
    // Import feedback belongs to the parent; return focus on either outcome.
  } finally {
    heading.current?.focus();
  }
}

function recoveryCopy(restored: GuestDraftRestore): Readonly<{ title: string; description: string }> {
  if (restored.status === "storage_error") return {
    title: "Your browser draft is unavailable",
    description: "This browser can’t read or save it right now.",
  };
  if (restored.status === "acknowledged") return {
    title: "This browser draft was already saved",
    description: "It is in your account. This is only the old copy.",
  };
  if (restored.status === "canonical") return {
    title: restored.draft.name || "Untitled presale",
    description: "Recovered copy from this browser. It is kept until your account has it.",
  };
  const reason = restored.status === "recovery_required" ? restored.reason : null;
  if (reason === "changed") return {
    title: "Your browser copies changed",
    description: "Another tab may have edited them.",
  };
  if (reason === "conflict") return {
    title: "Two copies of your draft",
    description: "They differ and can’t be joined. Download both to compare them.",
  };
  return {
    title: "Your old draft can’t open",
    description: "Download it to keep what you wrote.",
  };
}

function RecoveredDraftAction({ busy, unsavedDraft, activeOperation, separateDraft, descriptionId, onUse }: Readonly<{
  busy: boolean;
  unsavedDraft: boolean;
  activeOperation: boolean;
  separateDraft: boolean;
  descriptionId: string;
  onUse: () => void;
}>) {
  const explanation = activeOperation
    ? "Finish publishing and uploads first."
    : unsavedDraft ? "Save your current draft to your account first." : null;
  return <>
    <KitButton aria-describedby={explanation ? descriptionId : undefined} block disabled={busy || unsavedDraft || activeOperation} onClick={onUse} size="xl" variant="primary">
      {separateDraft ? "Open as a new draft" : "Open this draft"}
    </KitButton>
    {explanation ? <p id={descriptionId}>{explanation}</p> : null}
  </>;
}

/** Each copy as a file, byte for byte. Two copies say which is which. */
function GuestDraftExports({ snapshot, onExport }: Readonly<{ snapshot: GuestDraftSnapshot | null; onExport: (raw: string, name: string) => void }>) {
  if (snapshot === null) return null;
  const { retainedRaw, canonicalRaw } = snapshot;
  return <>
    {retainedRaw === null ? null : <KitButton onClick={() => onExport(retainedRaw, "blast-retained-draft.json")} size="xs">Download old copy</KitButton>}
    {canonicalRaw === null ? null : <KitButton onClick={() => onExport(canonicalRaw, "blast-versioned-draft.json")} size="xs">Download new copy</KitButton>}
  </>;
}
