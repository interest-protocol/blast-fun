"use client";

import { useState } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import clsx from "clsx";
import Link from "next/link";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { Avatar } from "#web/components/blast-ui/Avatar.tsx";
import { VerifiedBadge, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { RocketIcon } from "#web/components/blast-ui/blocks/home/posts/post-icons.tsx";
import { holderRows, sameColumns, settledColumns, tapeColumns, type HolderRow, type TapeColumns } from "./holders-tape.ts";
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
export function HoldersTape({ holders, nowMs, emptyNote, stale = false }: Readonly<{
  holders: readonly HomeHolderPosition[];
  /** Fixed per render pass, so every age on the card is measured from one clock. */
  nowMs: number;
  emptyNote: string;
  /** The newest read failed and these rows are the last good answer; say so rather than hide it. */
  stale?: boolean;
}>) {
  const { amountsHidden } = useShellPrefs();
  const rows = holderRows(holders, nowMs);
  /*
   * Held above the empty return, because hooks cannot sit behind one: a coin whose first read
   * answers no holders and whose second answers eight would change this component's hook order
   * mid-life if the state were declared after it.
   */
  const answered = tapeColumns(rows);
  const [settled, setSettled] = useState(answered);
  const columns = settledColumns(settled, answered);
  // React's own "adjust state when props change": a set that widened is written during the render
  // that widened it, so nothing paints the narrower table first.
  if (!sameColumns(settled, columns)) setSettled(columns);
  if (rows.length === 0) return <p className={styles.tapeEmpty}>{emptyNote}</p>;
  /*
   * Real table elements, and no ARIA roles on top of them. Overriding a table's `display` (grid,
   * here, to hold the board's columns) used to drop table semantics out of the accessibility tree
   * in Blink and WebKit, which is why the rest of the app draws its tables from divs and roles.
   * It no longer does: with `display: grid` on the table and `display: contents` on the sections,
   * Chromium's tree reads table → rowgroup → row → columnheader here, with the roles and without
   * them alike. Checked in headless Chromium against this component's own markup.
   */
  return <table className={styles.holdersTape} data-columns={columnsAttribute(columns)} data-stale={stale || undefined}>
    <caption className="sr">
      Holders of this coin, largest first
      {stale ? ". The last read failed; these are from the read before it." : null}
    </caption>
    <thead className={styles.tapeGroup}>
      <tr className={clsx(styles.holderGrid, styles.tapeHead)}>
        {/* "#" is a glyph, not a word: the column is called Rank where it is read aloud. */}
        <th className={styles.cRank} scope="col"><span aria-hidden="true">#</span><span className="sr">Rank</span></th>
        <th className={styles.cWho} scope="col">Holder</th>
        <th className={styles.cShare} scope="col">Share</th>
        <th className={clsx(styles.cValue, styles.toEnd)} scope="col">Value</th>
        {columns.entry ? <th className={clsx(styles.cEntry, styles.toEnd)} scope="col" title="USD paid per token across verified buys">Avg buy</th> : null}
        {columns.profit ? <th className={clsx(styles.cProfit, styles.toEnd)} scope="col">Profit</th> : null}
        {columns.thesis ? <th className={styles.cThesis} scope="col">Thesis</th> : null}
      </tr>
    </thead>
    <tbody className={styles.tapeGroup}>
      {rows.map((row) => <HolderRowView key={row.key} hidden={amountsHidden} row={row} columns={columns} />)}
    </tbody>
  </table>;
}

function columnsAttribute({ entry, profit, thesis }: TapeColumns): string {
  const values = entry ? (profit ? "figures" : "entry") : (profit ? "profit" : "plain");
  return values + (thesis ? "-thesis" : "-quiet");
}

function HolderRowView({ row, columns, hidden }: Readonly<{ hidden: boolean; row: HolderRow; columns: TapeColumns }>) {
  return <tr className={clsx(styles.holderGrid, styles.tapeRow)}>
    <td className={clsx(styles.cRank, styles.rank)}>{row.rank}</td>
    <td className={clsx(styles.cWho, styles.who)}><HolderName row={row} /></td>
    <HolderShare row={row} />
    {/* A figure the read did not answer is a dash, never a zero: a holder whose value is unknown
        has not been measured at nothing. */}
    <td className={clsx(styles.cValue, styles.num, styles.toEnd)}>{hidden ? HIDDEN_AMOUNT : row.value ?? dash}</td>
    {columns.entry ? <td className={clsx(styles.cEntry, styles.num, styles.toEnd, styles.second)}>{hidden ? HIDDEN_AMOUNT : row.averageEntry ?? <span title="Private or incomplete history" aria-label="Average unavailable">—</span>}</td> : null}
    {columns.profit ? <td className={clsx(styles.cProfit, styles.num, styles.toEnd)} data-dir={hidden ? undefined : row.profit?.direction}>
      {hidden ? HIDDEN_AMOUNT : row.profit?.text ?? dash}
    </td> : null}
    {columns.thesis ? <td className={styles.cThesis}><HolderThesis row={row} /></td> : null}
  </tr>;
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
    // "Copy address", not "Copy 0xab…cd": `CopyAddress` already reads the name first, so naming it
    // again in the action made the button announce the same address twice in a row.
    return <><WalletIcon className={styles.walletMark} /><CopyAddress value={row.address} name={row.name} copyLabel="Copy address" inline /></>;
  }
  const name = <><Avatar accountId={row.key} avatarUrl={row.avatar} size={24} /><span>{row.name}</span>{row.verified ? <VerifiedBadge className={uiSlots.verified} /> : null}</>;
  return row.path === null ? <span className={styles.holderName}>{name}</span>
    : <Link className={styles.holderName} href={row.path}>{name}</Link>;
}

/** The share of supply as a bar and a figure: the bar is read without counting digits (LEAN-8). */
function HolderShare({ row }: Readonly<{ row: HolderRow }>) {
  if (row.share === null || row.shareFraction === null) {
    return <td className={clsx(styles.cShare, styles.share)}>{dash}</td>;
  }
  return <td className={clsx(styles.cShare, styles.share)}>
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
  </td>;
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
