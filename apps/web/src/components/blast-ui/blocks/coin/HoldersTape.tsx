"use client";

import { IconButtonLink } from "../../kit/IconButton.tsx";
import type { MarketCapSupply } from "./holders-tape.ts";
import { LiveFigureCue } from "../../LiveFigureCue.tsx";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { LockIcon } from "../../kit/icons.tsx";
import { VestedWallets } from "./vested-wallets.ts";
import { useContext, useState } from "react";
import { atomsGrouped, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import clsx from "clsx";
import Link from "next/link";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { ChevronIcon, ExternalIcon, VerifiedBadge, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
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
export function HoldersTape({ holders, decimals, nowMs, supply, suiNames, emptyNote, observe, stale = false }: Readonly<{
  observe?: (node: HTMLElement | null) => void;
  decimals?: number;
  holders: readonly HomeHolderPosition[];
  supply?: MarketCapSupply | null;
  suiNames?: ReadonlyMap<string, string>;
  /** Fixed per render pass, so every age on the card is measured from one clock. */
  nowMs: number;
  emptyNote: string;
  /** The newest read failed and these rows are the last good answer; say so rather than hide it. */
  stale?: boolean;
}>) {
  const { amountsHidden } = useShellPrefs();
  const rows = holderRows(holders, nowMs, supply, suiNames, stale);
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
  return <table tabIndex={columns.entry || columns.profit || columns.thesis ? 0 : undefined} className={styles.holdersTape} data-columns={columnsAttribute(columns)} data-stale={stale || undefined}>
    <caption className="sr">
      Holders of this coin, largest first
      {stale ? ". The last read failed; these are from the read before it." : null}
    </caption>
    <thead className={styles.tapeGroup}>
      <tr className={clsx(styles.holderGrid, styles.tapeHead)}>
        {/* "#" is a glyph, not a word: the column is called Rank where it is read aloud. */}
        <th className={styles.cRank} scope="col"><span aria-hidden="true">#</span><span className="sr">Rank</span></th>
        <th className={styles.cWho} scope="col">Holder</th>
        <th className={clsx(styles.balanceHead, styles.toEnd)} scope="col">Balance</th>
        <th className={clsx(styles.cShare, styles.toEnd)} scope="col" title="Share of supply">Share</th>
        <th className={clsx(styles.cValue, styles.toEnd)} scope="col">Value</th>
        {columns.entry ? <th className={clsx(styles.cEntry, styles.toEnd)} scope="col" title="Average buy price × current circulating supply" aria-label="Estimated average buy market cap">Avg MC</th> : null}
        {columns.profit ? <th className={clsx(styles.cProfit, styles.toEnd)} scope="col">Profit</th> : null}
        {columns.thesis ? <th className={styles.cThesis} scope="col">Thesis</th> : null}
      </tr>
    </thead>
    <tbody className={styles.tapeGroup}>
      {rows.map((row) => <HolderRowView decimals={decimals} observe={observe} balance={holders[row.rank - 1]!.balance} key={row.key} hidden={amountsHidden} row={row} columns={columns} />)}
    </tbody>
  </table>;
}

function columnsAttribute({ entry, profit, thesis }: TapeColumns): string {
  const values = entry ? (profit ? "figures" : "entry") : (profit ? "profit" : "plain");
  return values + (thesis ? "-thesis" : "-quiet");
}

function HolderRowView({ row, columns, hidden, observe, balance, decimals }: Readonly<{ balance: string; decimals?: number; observe?: (node: HTMLElement | null) => void; hidden: boolean; row: HolderRow; columns: TapeColumns }>) {
  const vested = useContext(VestedWallets);
  const [open, setOpen] = useState(false);
  return <tr data-ui-row="" ref={observe} data-stat={row.key} className={clsx(styles.holderGrid, styles.tapeRow)}>
    <td className={clsx(styles.cRank, styles.rank)}>
      <span>{row.rank}</span>
      <KitButton variant="text" size="lg" aria-expanded={open} aria-label={`Holder ${row.rank} details`} onClick={() => setOpen(!open)}>
        {row.rank}<ChevronIcon aria-hidden="true" />
      </KitButton>
    </td>
    <td className={clsx(styles.cWho, styles.who)}><HolderName row={row} />
      {row.address && vested.has(row.address) && <span className={styles.vested} title="Receives locked tokens"><LockIcon /><span>Vested</span></span>}
    </td>
    <HolderDetails open={open} row={row} hidden={hidden} balance={balance} decimals={decimals} />
    <td className={clsx(styles.cShare, styles.num, styles.toEnd)}>{row.share ?? dash}</td>
    {/* A figure the read did not answer is a dash, never a zero: a holder whose value is unknown
        has not been measured at nothing. */}
    <td className={clsx(styles.cValue, styles.num, styles.toEnd)}><LiveFigureCue tradeId={balance} value={balance}>{hidden ? HIDDEN_AMOUNT : row.value ?? dash}</LiveFigureCue></td>
    <HolderMetrics columns={columns} row={row} hidden={hidden} />
  </tr>;
}

function HolderMetrics({ columns, row, hidden }: Readonly<{ columns: TapeColumns; row: HolderRow; hidden: boolean }>) {
  return <>
    {columns.entry ? <td className={clsx(styles.cEntry, styles.num, styles.toEnd, styles.second)}>{hidden ? HIDDEN_AMOUNT : row.averageEntry ?? <span title="Private or incomplete history" aria-label="Average market cap unavailable">—</span>}</td> : null}
    {columns.profit ? <td className={clsx(styles.cProfit, styles.num, styles.toEnd)} data-dir={hidden ? undefined : row.profit?.direction}>
      {hidden ? HIDDEN_AMOUNT : row.profit?.text ?? dash}
    </td> : null}
    {columns.thesis ? <td className={styles.cThesis}><HolderThesis row={row} /></td> : null}
  </>;
}

function HolderDetails({ row, open, hidden, balance, decimals }: Readonly<{ row: HolderRow; open: boolean; hidden: boolean; balance: string; decimals?: number }>) {
  const explorer = useWalletExplorer(row.address);
  const amount = hidden ? HIDDEN_AMOUNT : decimals === undefined ? balance + " base units" : atomsGrouped(BigInt(balance), decimals);
  return <td className={styles.holderDetails} data-expanded={open}>
    {explorer && <IconButtonLink size="xs" tone="plain" className={styles.explorer} href={explorer.url}
      aria-label={explorer.label} title={explorer.name} target="_blank" rel="noopener noreferrer">
      <ExternalIcon />
    </IconButtonLink>}
    <span className={styles.balance}><span>Balance </span>{amount}</span>
    {open && <div className={styles.extraDetails}>
      {!hidden && row.averageEntry && <span>Avg MC <strong>{row.averageEntry}</strong></span>}
      {!hidden && row.profit && <span>Profit <strong>{row.profit.text}</strong></span>}
      {row.thesis && <HolderThesis row={row} />}
    </div>}
  </td>;
}

const dash = <><span aria-hidden="true">&mdash;</span><span className="sr">No figure</span></>;

/**
 * The holder, by the name they chose or the wallet they traded from.
 *
 * A wallet reads shortened and copies in full (`CopyAddress`), because the thing a trader does with
 * another trader's address is paste it into an explorer, and half an address is no use there.
 */
function HolderName({ row }: Readonly<{ row: HolderRow }>) {
  if (row.path === null && row.address !== null) {
    // "Copy address", not "Copy 0xab…cd": `CopyAddress` already reads the name first, so naming it
    // again in the action made the button announce the same address twice in a row.
    return <><WalletIcon className={styles.walletMark} /><CopyAddress value={row.address} name={row.name} copyLabel="Copy address" inline /></>;
  }
  const name = <><AvatarBall name={row.key} src={row.avatar} tone={buyerTone(row.key)} size="xs" decorative /><span>{row.name}</span>{row.verified ? <VerifiedBadge className={uiSlots.verified} /> : null}</>;
  const address = row.address;
  return <>
    {row.path === null ? <span className={styles.holderName}>{name}</span>
      : <Link className={styles.holderName} href={row.path} title={`@${row.key}`}>{name}</Link>}
    {address && <CopyButton className={styles.holderCopy} label={`Copy wallet address for ${row.name}`} title="Copy wallet address"
      onCopy={async () => { await navigator.clipboard.writeText(address); return true; }} />}
  </>;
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
