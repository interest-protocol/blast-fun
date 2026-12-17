"use client";

import clsx from "clsx";

import { useId, useState } from "react";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DisclosureSummary } from "../../kit/DisclosureButton.tsx";
import claims from "./Claims.module.css";
import styles from "./Profile.module.css";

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
  return <details className={clsx(claims.fold, claims.foldTail)}>
    <DisclosureSummary className={claims.foldHead}><span className={claims.foldTool}>Open a public schedule by ID</span></DisclosureSummary>
    <div className={styles.profilePair}>
      <label htmlFor={input}>Schedule ID</label>
      <TextField id={input} value={id} placeholder="0x…" autoComplete="off" spellCheck={false}
        aria-invalid={invalid} aria-describedby={invalid ? input + "-hint" : undefined} onChange={event => setId(event.target.value)} />
      {invalid ? <span id={input + "-hint"}>Enter the complete Sui schedule ID.</span> : null}
      {href ? <KitButtonLink href={href} size="sm" variant="line">View schedule</KitButtonLink> : null}
    </div>
  </details>;
}
