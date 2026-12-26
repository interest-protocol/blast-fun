"use client";

import { useId, type ReactNode } from "react";
import { LAUNCH_DESCRIPTION_MAX, LAUNCH_NAME_MAX } from "@blast/core/modules/social/launch/model.ts";
import { mainActionForm } from "../../kit/main-action-form.ts";
import { MainAction, type ActionBlock } from "../../kit/MainAction.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { FileField, TextArea, TextField } from "../../kit/FormFields.tsx";
import { Spinner } from "../../kit/Spinner.tsx";
import { UploadIcon } from "../../Icons.tsx";
import { LOGO_PICK_MAX_MB, type CoinFieldProblem, type CoinFields, type LogoPick } from "./coin-fields.ts";
import styles from "./EditCoin.module.css";

const INPUTS = { name: "-name", description: "-description", iconUrl: "-logo" } as const;

/** The first field that cannot be saved; a press goes to it. An empty one is only waiting. */
function editBlock(id: string, draft: CoinFields, problem: CoinFieldProblem | null, changed: boolean): ActionBlock | null {
  if (problem) return {
    reason: problem.action, tone: draft[problem.field].trim() ? "wrong" : "fill",
    goTo: () => document.getElementById(id + (problem.field === "iconUrl" && !draft.iconUrl ? "-upload" : INPUTS[problem.field]))?.focus(),
  };
  return changed ? null : { reason: "No changes yet" };
}

/**
 * The logo box: the new logo beside its name. The file input covers the whole box, so a press,
 * a key and a file dropped on it all work without a script. A refusal takes the hint's line.
 */
function LogoBox({ id, symbol, iconUrl, logo: { preview, uploading, error, onPick } }: Readonly<{ id: string; symbol: string; iconUrl: string; logo: LogoPick }>) {
  const label = iconUrl ? "Upload a new logo" : "Upload a logo";
  return <div className={styles.logoBox} aria-busy={uploading}>
    <span className={styles.logoMark}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the picked file, still in the browser */}
      {preview ? <img alt="" src={preview} width={56} height={56} /> : <CoinMark coin={{ key: "logo", symbol, iconUrl: iconUrl || null }} size={55} />}
      {uploading ? <span className={styles.logoBusy}><Spinner /></span> : null}
    </span>
    <span className={styles.logoText}>
      <strong>{uploading ? "Uploading logo" : label}</strong>
      <span id={id + "-hint"} role="status" data-tone={error ? "bad" : undefined}>{error || `PNG or JPG up to ${LOGO_PICK_MAX_MB} MB, GIF or WebP up to 2 MB`}</span>
    </span>
    <UploadIcon strokeWidth={2} />
    <FileField id={id} className={styles.logoFile} accept="image/png,image/jpeg,image/webp,image/gif" aria-label={label} aria-describedby={id + "-hint"} title=""
      disabled={uploading} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) onPick(file);
      }} />
  </div>;
}

export function CoinEditForm({ draft, setDraft, symbol, logo, banner, problem, changed, status, pending, note, onSave }: Readonly<{
  draft: CoinFields;
  setDraft: (next: CoinFields) => void;
  symbol: string;
  logo: LogoPick;
  /** The banner's own editor, which saves by itself. */
  banner?: ReactNode;
  problem: CoinFieldProblem | null;
  /** Whether a save would change anything. */
  changed: boolean;
  status: string;
  pending: boolean;
  note: string;
  onSave: () => void;
}>) {
  const id = useId();
  return <form className={styles.form} {...mainActionForm}>
    <div className={styles.identity}>
      <div><strong>${symbol}</strong><p>The ticker is permanent.</p></div>
    </div>
    <fieldset disabled={!!status || pending}>
      <div className={styles.logo}>
        <LogoBox id={id + "-upload"} symbol={symbol} iconUrl={draft.iconUrl} logo={logo} />
        <label htmlFor={id + "-logo"}>Or use a link
          <TextField id={id + "-logo"} inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="https://" value={draft.iconUrl}
            disabled={logo.uploading} onChange={event => setDraft({ ...draft, iconUrl: event.target.value })} />
        </label>
      </div>
      {banner}
      <label htmlFor={id + "-name"}>Name
        <TextField id={id + "-name"} value={draft.name} aria-required maxLength={LAUNCH_NAME_MAX} onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label htmlFor={id + "-description"}>Description
        <TextArea id={id + "-description"} rows={3} resize="none" maxLength={LAUNCH_DESCRIPTION_MAX} value={draft.description}
          onChange={event => setDraft({ ...draft, description: event.target.value })} />
      </label>
    </fieldset>
    <p role="status" className={styles.note}>{note}</p>
    <MainAction type="submit" verb={pending ? "Check transaction status" : "Save changes"} working={status ? `${status}…` : logo.uploading ? "Uploading logo…" : null}
      block={pending ? null : editBlock(id, draft, problem, changed)} onPress={onSave} />
  </form>;
}
