"use client";

import { useId, useState } from "react";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/social/profile/Profile.module.css";

function scheduleLink(input: string) {
  try {
    return vestingPath(input);
  } catch {
    return null;
  }
}

/** Open an existing public detail without connecting a wallet. */
export function PublicSchedule() {
  const [id, setId] = useState("");
  const input = useId();
  const href = scheduleLink(id);
  const invalid = !!id.trim() && !href;
  return <details className={styles.breakdown}>
    <summary>Open a public schedule by ID</summary>
    <div className={styles.profilePair}>
      <label htmlFor={input}>Schedule ID</label>
      <TextField id={input} value={id} placeholder="0x…" autoComplete="off" spellCheck={false}
        aria-invalid={invalid} aria-describedby={invalid ? input + "-hint" : undefined} onChange={event => setId(event.target.value)} />
      {invalid ? <span id={input + "-hint"}>Enter the complete Sui schedule ID.</span> : null}
      {href ? <KitButtonLink href={href} size="sm" variant="line">View schedule</KitButtonLink> : null}
    </div>
  </details>;
}
