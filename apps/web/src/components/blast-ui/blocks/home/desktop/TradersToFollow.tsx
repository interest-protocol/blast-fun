"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { KitButtonLink } from "../../../kit/KitButton.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { IntentLink } from "../../../NavigationLink.tsx";
import styles from "./TradersToFollow.module.css";

/** A trader worth following. */
export type TraderToFollow = Readonly<{
  key: string;
  name: string;
  src?: string | null;
  href: string;
  /** What they made in the last seven days ("$1.2K", no sign). Null: the viewer's own, while they hide their balances. */
  profit: string | null;
  /** The follow button; it can come a moment later, and its room is kept. */
  follow: ReactNode;
}>;

/** Who did best this week, each with a Follow button, beside the Theses feed on a wide screen. */
export function TradersToFollow({ rows, allHref }: Readonly<{
  /** Null while they load. */
  rows: readonly TraderToFollow[] | null;
  /** The whole ranking. */
  allHref: string;
}>) {
  return <aside aria-label="Traders to follow" className={styles.side}>
    <section aria-label="Traders to follow" className={styles.card}>
      <div className={styles.head}><h3 className={styles.title}>Traders to follow</h3><span className={styles.total}>7d</span></div>
      {rows === null ? <SkeletonRows count={5} label="Traders to follow" /> : <ul className={styles.list}>
        {rows.map(({ key, name, src, href, profit, follow }) => <li className={styles.trader} key={key}>
          <AvatarBall decorative name={name} size="sm" src={src} toneKey={key} />
          <IntentLink aria-label={profit === null ? `${name}, amount hidden` : `${name}, up ${profit} in 7 days`} className={styles.open} href={href}>
            <b className={styles.name} dir="auto">{name}</b>
            <span className={clsx("num", styles.profit)}>{profit === null ? HIDDEN_AMOUNT : `+${profit}`}</span>
          </IntentLink>
          <span className={styles.follow}>{follow}</span>
        </li>)}
      </ul>}
      <KitButtonLink className={styles.more} href={allHref} size="sm" variant="text">See the full ranking</KitButtonLink>
    </section>
  </aside>;
}
