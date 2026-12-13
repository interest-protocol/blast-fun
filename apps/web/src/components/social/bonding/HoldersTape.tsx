"use client";

import Link from "next/link";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { VerifiedBadge } from "#web/components/blast-ui/Icons.tsx";
import { RocketIcon } from "#web/components/blast-ui/blocks/home/posts/post-icons.tsx";
import { holderRows, type HolderRow } from "./holders-tape.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import styles from "./bonding-coin.module.css";

/**
 * The board's Holders tape: who is in this coin, how much of it they hold, what they paid, what they
 * are up, and the thesis they wrote.
 *
 * Holders is the tape's first tab and its default at every width (Jose, 2026-12-11, from a Fomo coin
 * page): "who else is in this, and why" is the question a trader opens a coin to answer, and a tape
 * that opens on anonymous trades answers it last. The thesis gets its own column rather than a
 * second row, so every row stays one line tall and the card does not move when a long why lands.
 *
 * Rockets and the thesis's age ride the same read, behind `?why=1`. A row whose caller did not ask
 * shows the why without them rather than a zero nobody counted.
 */
export function HoldersTape({ holders, nowMs, emptyNote }: Readonly<{
  holders: readonly HomeHolderPosition[];
  /** Fixed per render pass, so every age on the card is measured from one clock. */
  nowMs: number;
  emptyNote: string;
}>) {
  const rows = holderRows(holders, nowMs);
  if (rows.length === 0) return <p className={styles.tapeEmpty}>{emptyNote}</p>;
  return <div className={styles.holdersTape}>
    <div className={`${styles.holderGrid} ${styles.tapeHead}`} role="row">
      <span className={styles.cRank} role="columnheader">#</span>
      <span className={styles.cWho} role="columnheader">Holder</span>
      <span className={styles.cShare} role="columnheader">Share</span>
      <span className={`${styles.cValue} ${styles.toEnd}`} role="columnheader">Value</span>
      <span className={`${styles.cEntry} ${styles.toEnd}`} role="columnheader">Average buy</span>
      <span className={`${styles.cProfit} ${styles.toEnd}`} role="columnheader">Profit</span>
      <span className={styles.cThesis} role="columnheader">Thesis</span>
    </div>
    {rows.map((row) => <HolderRowView key={row.key} row={row} />)}
  </div>;
}

function HolderRowView({ row }: Readonly<{ row: HolderRow }>) {
  return <div className={`${styles.holderGrid} ${styles.tapeRow}`} role="row">
    <span className={`${styles.cRank} ${styles.rank}`}>{row.rank}</span>
    <span className={`${styles.cWho} ${styles.who}`}><HolderName row={row} /></span>
    <HolderShare row={row} />
    {/* A figure the read did not answer is a dash, never a zero: a holder whose value is unknown
        has not been measured at nothing. */}
    <span className={`${styles.cValue} ${styles.num} ${styles.toEnd}`}>{row.value ?? dash}</span>
    <span className={`${styles.cEntry} ${styles.num} ${styles.toEnd} ${styles.second}`}>{row.averageEntry ?? dash}</span>
    <span className={`${styles.cProfit} ${styles.num} ${styles.toEnd}`} data-dir={row.profit?.direction}>
      {row.profit ? row.profit.text : dash}
    </span>
    <span className={styles.cThesis}><HolderThesis row={row} /></span>
  </div>;
}

const dash = <><span aria-hidden="true">&mdash;</span><span className="sr">No figure</span></>;

/**
 * The holder, by the name they chose or the wallet they traded from.
 *
 * A wallet reads shortened and copies in full (`CopyAddress`), because the thing a trader does with
 * another trader's address is paste it into an explorer, and half an address is no use there.
 */
function HolderName({ row }: Readonly<{ row: HolderRow }>) {
  if (row.address !== null) {
    return <CopyAddress value={row.address} name={row.name} copyLabel={`Copy ${row.name}`} inline />;
  }
  const name = <>{row.name}{row.verified ? <VerifiedBadge className="verified" /> : null}</>;
  return row.path === null ? <span className={styles.holderName}>{name}</span>
    : <Link className={styles.holderName} href={row.path}>{name}</Link>;
}

/** The share of supply as a bar and a figure: the bar is read without counting digits (LEAN-8). */
function HolderShare({ row }: Readonly<{ row: HolderRow }>) {
  if (row.share === null || row.shareFraction === null) {
    return <span className={`${styles.cShare} ${styles.share}`}>{dash}</span>;
  }
  return <span className={`${styles.cShare} ${styles.share}`}>
    {/*
      * A rect on a 100-unit viewBox rather than the kit's `.k-prog`, which takes its length from an
      * inline `--p`. Production sends `style-src-attr 'unsafe-hashes'` with one allowed hash
      * (`web-security/browser-policy.ts`), so a per-row style attribute is dropped: the bar would be
      * empty in the server's HTML and snap to length at hydration. `width` on a rect is a real
      * attribute, so the bar is its true length in the first paint. The look is `.k-prog`'s.
      */}
    <svg aria-hidden="true" className={styles.shareTrack} viewBox="0 0 100 1" preserveAspectRatio="none">
      <rect className={styles.shareFill} x="0" y="0" width={Math.max(1, Math.round(row.shareFraction * 100))} height="1" />
    </svg>
    <span className={styles.num}>{row.share}</span>
  </span>;
}

/**
 * The holder's latest why, clamped to two lines, with its rockets and its age at the end.
 *
 * Clamped rather than truncated with an ellipsis in the string: the full text stays in the DOM, so a
 * screen reader and a find-in-page both get all of it while the row stays one height.
 */
function HolderThesis({ row }: Readonly<{ row: HolderRow }>) {
  const { thesis } = row;
  if (thesis === null) return <span className={styles.thesisNone} aria-hidden="true">&mdash;</span>;
  return <span className={styles.thesis}>
    <span className={styles.thesisText}>{thesis.text}</span>
    {thesis.rockets === null && thesis.age === null ? null : <span className={styles.thesisMeta}>
      {thesis.rockets === null ? null : <>
        <RocketIcon />
        <span className={styles.num}>{thesis.rockets.toLocaleString("en-US")}</span>
        <span className="sr">{thesis.rockets === 1 ? "rocket" : "rockets"}</span>
      </>}
      {thesis.age === null ? null : <span className={styles.thesisAge}>{thesis.age}</span>}
    </span>}
  </span>;
}
