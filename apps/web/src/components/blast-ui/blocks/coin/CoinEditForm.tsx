"use client";

import { useId } from "react";
import { LAUNCH_DESCRIPTION_MAX, LAUNCH_NAME_MAX } from "@blast/core/modules/social/launch/model.ts";
import { mainActionForm } from "../../kit/main-action-form.ts";
import { MainAction, type ActionBlock } from "../../kit/MainAction.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { TextArea, TextField } from "../../kit/FormFields.tsx";
import type { CoinFieldProblem, CoinFields } from "./coin-fields.ts";
import styles from "./EditCoin.module.css";

const INPUTS = { name: "-name", description: "-description", iconUrl: "-logo" } as const;

/** The first field that cannot be saved; a press goes to it. An empty one is only waiting. */
function editBlock(id: string, draft: CoinFields, problem: CoinFieldProblem | null, changed: boolean): ActionBlock | null {
  if (problem) return {
    reason: problem.action, tone: draft[problem.field].trim() ? "wrong" : "fill",
    goTo: () => document.getElementById(id + INPUTS[problem.field])?.focus(),
  };
  return changed ? null : { reason: "No changes yet" };
}

export function CoinEditForm({ draft, setDraft, symbol, coinType, iconUrl, problem, changed, status, pending, note, onSave }: Readonly<{
  draft: CoinFields;
  setDraft: (next: CoinFields) => void;
  symbol: string;
  coinType: string;
  iconUrl: string;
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
      <CoinMark coin={{ key: coinType, coinType, symbol, iconUrl }} size={44} />
      <div><strong>${symbol}</strong><p>The ticker is permanent.</p></div>
    </div>
    <fieldset disabled={!!status || pending}>
      <label htmlFor={id + "-name"}>Name
        <TextField id={id + "-name"} value={draft.name} aria-required maxLength={LAUNCH_NAME_MAX} onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label htmlFor={id + "-description"}>Description
        <TextArea id={id + "-description"} rows={3} resize="none" maxLength={LAUNCH_DESCRIPTION_MAX} value={draft.description}
          onChange={event => setDraft({ ...draft, description: event.target.value })} />
      </label>
      <label htmlFor={id + "-logo"}>Logo URL
        <TextField id={id + "-logo"} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://" value={draft.iconUrl}
          onChange={event => setDraft({ ...draft, iconUrl: event.target.value })} />
      </label>
    </fieldset>
    <p role="status" className={styles.note}>{note}</p>
    <MainAction type="submit" verb={pending ? "Check transaction status" : "Save changes"} working={status ? `${status}…` : null}
      block={pending ? null : editBlock(id, draft, problem, changed)} onPress={onSave} />
  </form>;
}
