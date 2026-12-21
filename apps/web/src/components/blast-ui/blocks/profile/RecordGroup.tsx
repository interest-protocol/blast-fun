"use client";

import styles from "./Profile.module.css";
import { PresaleHeader, PresaleRow, StatusChip } from "./PresaleRows.tsx";
import type { SideRow } from "./presale-row-model.ts";

export function RecordGroup({ title, detail, rows }: Readonly<{ title: string; detail: string; rows: readonly SideRow[] }>) {
  if (!rows.length) return null;
  return <>
    <PresaleHeader title={title} detail={detail} />
    {rows.map(row => <PresaleRow lane={title} key={row.presale.presale_id} presale={row.presale} sub={row.sub}
      value={row.right ? <>
        <b className={row.right.tone ? styles[row.right.tone] : undefined}>{row.right.top}</b>
        {row.right.bottom && <span>{row.right.bottom}</span>}
      </> : row.status && <StatusChip status={row.status} />} />)}
  </>;
}
