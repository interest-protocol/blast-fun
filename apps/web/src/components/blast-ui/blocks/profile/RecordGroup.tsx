"use client";

import clsx from "clsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import styles from "#web/components/social/profile/Profile.module.css";
import { PresaleMark, StatusChip } from "#web/components/social/profile/parts.tsx";
import type { SideRow } from "#web/components/social/profile/profile-model.ts";

function Row({ row }: Readonly<{ row: SideRow }>) {
  return (
    <Link className={styles.lrow} href={presalePath(row.presale.presale_id)}>
      <PresaleMark presale={row.presale} />
      <span className={styles.t}>
        {row.presale.verified_team ? <span className={styles.named}><b>{row.presale.name}</b><CoinVerifiedMark size="sm" /></span> : <b>{row.presale.name}</b>}
        <span>{row.sub}</span>
      </span>
      {row.right ? (
        <span className={styles.v}>
          <b className={row.right.tone ? styles[row.right.tone] : undefined}>{row.right.inner ? <span>{row.right.top}</span> : row.right.top}</b>
          {row.right.bottom ? <span className={styles.muted}>{row.right.bottom}</span> : null}
        </span>
      ) : row.status ? (
        <StatusChip status={row.status} />
      ) : null}
    </Link>
  );
}

export function RecordGroup({ title, count, rows }: Readonly<{ title: string; count?: number; rows: readonly SideRow[] }>) {
  if (rows.length === 0) return null;
  return (
    <div className={clsx("card", styles.listCard)}>
      <h3 className={styles.lcH}>
        <span>{title}</span>
        {count !== undefined ? <span className={styles.num}>{count}</span> : null}
      </h3>
      {rows.map((row) => (
        <Row key={row.presale.presale_id} row={row} />
      ))}
    </div>
  );
}
