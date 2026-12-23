"use client";

import { useId } from "react";
import { mainActionForm } from "../../kit/main-action-form.ts";
import { MainAction } from "../../kit/MainAction.tsx";
import { FieldGroup, TextField } from "../../kit/FormFields.tsx";
import { fieldBlock } from "./field-block.ts";
import styles from "./EditCoin.module.css";

export type CoinLinkField = Readonly<{ key: string; label: string; placeholder: string; pre?: string; maxLength: number; action: string }>;

/**
 * A coin's project links as its creator edits them: one field per link, a fixed prefix (`@`,
 * `t.me/`) beside the field rather than in it, each field's problem under it, and one Save.
 */
export function CoinLinksForm({ fields, values, errors, onChange, onSave, saving, changed, message }: Readonly<{
  fields: readonly CoinLinkField[];
  values: Readonly<Record<string, string>>;
  errors: Readonly<Record<string, string>>;
  onChange: (key: string, value: string) => void;
  onSave: () => void;
  saving: boolean;
  /** Whether a save would change anything. */
  changed: boolean;
  message: string;
}>) {
  const id = useId();
  const block = fieldBlock(fields, errors, (key) => `${id}-${key}`);
  return <form className={styles.form} {...mainActionForm}>
    <p className={styles.note}>Leave a field empty to remove that link.</p>
    <fieldset disabled={saving}>
      {fields.map((field) => {
        const error = errors[field.key] ?? "";
        const input = <TextField id={`${id}-${field.key}`} value={values[field.key] ?? ""} maxLength={field.maxLength} autoCapitalize="none" autoComplete="off"
          spellCheck={false} placeholder={field.placeholder} aria-invalid={error ? true : undefined} aria-describedby={`${id}-${field.key}-msg`}
          onChange={(event) => onChange(field.key, event.currentTarget.value)} />;
        return <div className={styles.field} key={field.key}>
          <label htmlFor={`${id}-${field.key}`}>{field.label}</label>
          {field.pre ? <FieldGroup><span aria-hidden="true">{field.pre}</span>{input}</FieldGroup> : input}
          <span id={`${id}-${field.key}-msg`} className={styles.note}>{error}</span>
        </div>;
      })}
    </fieldset>
    <p role="status" className={styles.note}>{message}</p>
    <MainAction type="submit" verb="Save links" working={saving ? "Saving links…" : null}
      block={changed ? block : block ?? { reason: "No changes yet" }} onPress={onSave} />
  </form>;
}
