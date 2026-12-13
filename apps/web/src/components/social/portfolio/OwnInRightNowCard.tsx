"use client";

/*
 * "In right now": the viewer's open presale positions, as the Portfolio page's right column shows
 * them. It was the profile's right column too until the 2026-12-11 "Profile is the only place"
 * board gave the profile its own live positions card and no right column at all.
 */
import clsx from "clsx";

import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { SocialMePresales } from "@blast/core/web/contracts/profile-page.ts";

import { PresaleMark, StatusChip } from "../profile/parts";
import { ownInRightNow, type SideRow } from "../profile/profile-model";
import styles from "../profile/Profile.module.css";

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

/** One's own "In right now" (open positions); nothing is drawn when there are none. */
export function OwnInRightNowCard({ me, hidden, nowMs }: Readonly<{ me: SocialMePresales | null; hidden: boolean; nowMs: number }>) {
  const rows = me ? ownInRightNow(me.positions, nowMs, hidden) : [];
  if (rows.length === 0) return null;
  return (
    <div className={clsx("card", styles.listCard)} data-aside-card="">
      <h3 className={styles.lcH}><span>In right now</span></h3>
      {rows.map((row) => <Row key={row.presale.presale_id} row={row} />)}
    </div>
  );
}
