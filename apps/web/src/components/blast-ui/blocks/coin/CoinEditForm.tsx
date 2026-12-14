"use client";

import { useId } from "react";
import { LAUNCH_DESCRIPTION_MAX, LAUNCH_NAME_MAX } from "@blast/core/modules/social/launch/model.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { TextArea, TextField } from "../../kit/FormFields.tsx";
import type { CoinFields } from "#web/components/social/bonding/coin-edit.ts";
import styles from "#web/components/social/bonding/EditCoin.module.css";

export function CoinEditForm({ draft, setDraft, symbol, coinType, iconUrl, disabled, status, pending, note, onSave }: Readonly<{
  draft: CoinFields;
  setDraft: (next: CoinFields) => void;
  symbol: string;
  coinType: string;
  iconUrl: string;
  disabled: boolean;
  status: string;
  pending: boolean;
  note: string;
  onSave: () => void;
}>) {
  const id = useId();
  return <form className={styles.form} onSubmit={event => {
    event.preventDefault();
    if (!disabled) onSave();
  }}>
    <div className={styles.identity}>
      <CoinMark coin={{ key: coinType, coinType, iconUrl }} size={44} />
      <div><strong>${symbol}</strong><p>The ticker is permanent.</p></div>
    </div>
    <fieldset disabled={!!status || pending}>
      <label htmlFor={id + "-name"}>Name
        <TextField id={id + "-name"} value={draft.name} required maxLength={LAUNCH_NAME_MAX} onChange={event => setDraft({ ...draft, name: event.target.value })} />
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
    <KitButton type="submit" variant="primary" size="xl" block disabled={disabled} loading={!!status} loadingLabel={status}>
      {status || (pending ? "Check transaction" : "Save changes")}
    </KitButton>
  </form>;
}
