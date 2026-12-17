"use client";

import { useId } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { FieldGroup, TextField } from "../../kit/FormFields.tsx";
import styles from "./EditCoin.module.css";

export type CoinLinkField = Readonly<{ key: string; label: string; placeholder: string; pre?: string; maxLength: number }>;

/**
 * A coin's project links as its creator edits them: one field per link, a fixed prefix (`@`,
 * `t.me/`) beside the field rather than in it, each field's problem under it, and one Save.
 */
export function CoinLinksForm({ fields, values, errors, onChange, onSave, saving, canSave, message }: Readonly<{
  fields: readonly CoinLinkField[];
  values: Readonly<Record<string, string>>;
  errors: Readonly<Record<string, string>>;
  onChange: (key: string, value: string) => void;
  onSave: () => void;
  saving: boolean;
  canSave: boolean;
  message: string;
}>) {
  const id = useId();
  return <form className={styles.form} onSubmit={(event) => {
    event.preventDefault();
    if (canSave && !saving) onSave();
  }}>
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
    <KitButton type="submit" variant="primary" size="xl" block disabled={!canSave} loading={saving} loadingLabel="Saving links">
      Save links
    </KitButton>
  </form>;
}
