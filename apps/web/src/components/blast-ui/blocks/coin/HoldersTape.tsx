"use client";

import { NEVER_BOUGHT } from "./holder-line.ts";
import { IconButtonLink } from "../../kit/IconButton.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { WalletConceptIcon } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import type { HolderTag, HolderTagSeen, HolderThesis, MarketCapSupply } from "./holders-tape.ts";
import { describeTag } from "./wallet-tags.ts";
import { ServiceTag } from "./ServiceTag.tsx";
import { CopyValue } from "../../kit/CopyValue.tsx";
import { LiveFigureCue } from "../../LiveFigureCue.tsx";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { KitWindow, KitWindowPopup, KitWindowTrigger } from "../../kit/KitWindow.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { VestedWallets } from "./vested-wallets.ts";
import { useCallback, useContext, useState, type ReactNode } from "react";
import { atomsGrouped, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import clsx from "clsx";
import Link from "next/link";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { ExternalIcon, VerifiedBadge } from "#web/components/blast-ui/Icons.tsx";
import { STANCE_LABELS } from "./thesis-stance.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { compactBalance, holderPosition, holderRows, mayBeOwn, sameColumns, settledColumns, tapeColumns, type HolderRow, type OwnKeys, type TapeColumns } from "./holders-tape.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import styles from "./bonding-coin.module.css";

/** Holder balances and public wallet actions with one expandable published thesis per wallet. */
export function HoldersTape({ symbol, tags, smartRule, holders, decimals, theses, supply, suiNames, own, emptyNote, observe, stale = false }: Readonly<{
  observe?: (node: HTMLElement | null) => void;
  symbol?: string;
  tags?: ReadonlyMap<string, ReadonlyMap<HolderTag, HolderTagSeen>>;
  /** The rule the leaderboard read tagged Smart Money by; absent is the original net-profit rule. */
  smartRule?: SmartMoneyRule;
  decimals?: number;
  holders: readonly HomeHolderPosition[];
  supply?: MarketCapSupply | null;
  suiNames?: ReadonlyMap<string, string>;
  /** The viewer's own rows (`ownKeys`), whose money hides with their balances. */
  own?: OwnKeys;
  theses?: ReadonlyMap<string, HolderThesis>;
  emptyNote: string;
  /** The newest read failed and these rows are the last good answer; say so rather than hide it. */
  stale?: boolean;
}>) {
  const { amountsHidden } = useShellPrefs();
  const rows = holderRows(holders, supply, suiNames, stale);
  const [expanded, setExpanded] = useState<string | null>(null);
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
  return <table tabIndex={columns.entry || columns.profit ? 0 : undefined} className={styles.holdersTape} data-columns={columnsAttribute(columns)} data-stale={stale || undefined}>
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
      </tr>
    </thead>
    <tbody className={styles.tapeGroup}>
      {rows.map(row => {
        const thesis = row.address && !stale ? theses?.get(row.address) : undefined;
        const open = expanded === row.key;
        return <HolderRowView key={row.key} symbol={symbol} row={row} tags={row.address && !stale ? tags?.get(row.address) : undefined} smartRule={smartRule} columns={columns} hidden={amountsHidden && mayBeOwn(own, row.key)} observe={observe}
          decimals={decimals} balance={holders[row.rank - 1]!.balance} thesis={thesis} open={open}
          toggle={() => setExpanded(open ? null : row.key)} />;
      })}
    </tbody>
  </table>;
}

function columnsAttribute({ entry, profit }: TapeColumns): string {
  return entry ? (profit ? "figures" : "entry") : (profit ? "profit" : "plain");
}

function entryLabel(row: HolderRow) {
  if (row.averageEntry && !row.concentrated) return "Avg entry " + row.averageEntry + " MC";
  // A service's tag already says why it holds the coin.
  if (row.neverBought && !row.concentrated && !row.service) return NEVER_BOUGHT;
  return row.share && row.share + " of supply";
}

/** The line under the name on a phone: what the wallet is, then its entry or share. */
function EntryLine({ row, hidden }: Readonly<{ row: HolderRow; hidden: boolean }>) {
  if (hidden && !row.service) return null;
  return <span className={styles.entryLine} data-concentrated={row.concentrated || undefined}>
    <ServiceTag service={row.service} />
    {!hidden && <span className={styles.entryShare}>{entryLabel(row)}</span>}
  </span>;
}

function HolderRowView({ symbol, row, tags, smartRule, columns, hidden, observe, balance, decimals, thesis, open, toggle }: Readonly<{
  symbol?: string; smartRule?: SmartMoneyRule; balance: string; decimals?: number; observe?: (node: HTMLElement | null) => void; hidden: boolean;
  row: HolderRow; tags?: ReadonlyMap<HolderTag, HolderTagSeen>; columns: TapeColumns; thesis?: HolderThesis; open: boolean; toggle: () => void;
}>) {
  const vested = useContext(VestedWallets);
  const locked = !!row.address && vested.has(row.address);
  const label = "Holder " + row.rank + (thesis ? " thesis" : " details");
  return <tr data-ui-row="" data-has-thesis={!!thesis || undefined} ref={observe} data-stat={row.key} className={clsx(styles.holderGrid, styles.tapeRow)}>
    <td className={clsx(styles.cRank, styles.rank)}>
      <span>{row.rank}</span>
      <DisclosureButton variant="ghost" aria-expanded={open} aria-label={label} title={thesis ? "Thesis" : undefined} onClick={toggle}>{row.rank}</DisclosureButton>
    </td>
    <td className={clsx(styles.cWho, styles.who)} data-tagged={tags?.size || undefined}><HolderName row={row} />
      {/* Beside the name where the row has room; on a phone it moves to the line under the name
          (`entryLine`), so the short address stays whole. Only one of the two is ever displayed. */}
      {row.service && <span className={styles.serviceBeside}><ServiceTag service={row.service} /></span>}
      <WalletTags tags={tags} smartRule={smartRule} locked={locked} />
      <EntryLine row={row} hidden={hidden} />
    </td>
    <HolderDetails symbol={symbol} open={open} row={row} hidden={hidden} balance={balance} decimals={decimals} />
    {/* The market cap is beside it, so the share alone gives the balance away. */}
    <td data-concentrated={!hidden && row.concentrated || undefined} className={clsx(styles.cShare, styles.num, styles.toEnd)}>{hidden ? HIDDEN_AMOUNT : row.share ?? dash}</td>
    {/* A figure the read did not answer is a dash, never a zero: a holder whose value is unknown
        has not been measured at nothing. */}
    <td className={clsx(styles.cValue, styles.num, styles.toEnd)}><LiveFigureCue tradeId={balance} value={balance}>{hidden ? HIDDEN_AMOUNT : row.value ?? dash}</LiveFigureCue></td>
    <HolderMetrics columns={columns} row={row} hidden={hidden} />
    {open && thesis && <td className={styles.holderThesis}>
      <span data-stance={thesis.stance}>{STANCE_LABELS[thesis.stance]}</span>
      <ThesisPreview key={thesis.id} thesis={thesis} />
    </td>}
  </tr>;
}

const tradeDay = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

function tradeDate(at?: number) {
  return at ? " · " + tradeDay.format(at) : "";
}

function WalletTags({ tags, smartRule, locked }: Readonly<{ tags?: ReadonlyMap<HolderTag, HolderTagSeen>; smartRule?: SmartMoneyRule; locked: boolean }>) {
  const lock = locked && <span className={styles.vested} title={tags?.size ? undefined : "Receives locked tokens"}><WalletConceptIcon concept="vested" /><span>Vested</span></span>;
  if (!tags?.size) return lock;
  const described = [...tags].map(([key, seen]) => ({ key, at: seen.at, ...describeTag(key, seen.reasons, smartRule) }));
  const label = [...described.map(tag => tag.name), ...(locked ? ["Vested"] : [])].join(", ");
  return <KitPopover>
    <KitPopoverTrigger className={styles.walletTags} openOnHover aria-label={label}>
      {described.map(tag => <WalletConceptIcon key={tag.key} concept={tag.key} name={tag.key === "smart-money" ? tag.name : undefined} />)}{lock}
    </KitPopoverTrigger>
    <KitPopoverNote label="Wallet tags">
      {described.map(tag => <div key={tag.key}>
        <strong>{tag.name}</strong>{tradeDate(tag.at)}
        {(tag.facts.length ? tag.facts : [tag.detail]).map(line => <div key={line}>{line}</div>)}
      </div>)}
      {locked && <div><strong>Vested</strong> · Receives locked tokens.</div>}
    </KitPopoverNote>
  </KitPopover>;
}

function ThesisPreview({ thesis }: Readonly<{ thesis: HolderThesis }>) {
  // A rotation can make the preview fit. Keep the reader mounted until dismissal.
  const [reading, setReading] = useState(false);
  const [clipped, setClipped] = useState(false);
  // Measure the rendered lines. Keep their width independent of the trigger, even on resize.
  const measure = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    const check = () => setClipped(node.scrollHeight > node.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div className={styles.thesisPreview}>
    <span key={thesis.text} ref={measure} className={styles.thesisLines}>{thesis.text}</span>
    {(clipped || reading) && <KitWindow
      onOpenChange={open => { if (open) setReading(true); }}
      onOpenChangeComplete={open => { if (!open) setReading(false); }}
    >
      <KitWindowTrigger aria-label="Read full thesis" render={<KitButton variant="text" className={styles.readThesis} />} />
      <KitWindowPopup wide title={STANCE_LABELS[thesis.stance] + " thesis"}>
        <div className={styles.fullThesis} role="region" aria-label="Thesis text" tabIndex={0}>{thesis.text}</div>
      </KitWindowPopup>
    </KitWindow>}
  </div>;
}

/** Why a holder has no average: it never bought, or its buys are private or unread. */
function NoAverage({ neverBought }: Pick<HolderRow, "neverBought">) {
  if (neverBought) return <span title="Sent to this wallet, not bought">Received</span>;
  return <span role="img" title="Private or incomplete history" aria-label="Average market cap unavailable">—</span>;
}

function HolderMetrics({ columns, row, hidden }: Readonly<{ columns: TapeColumns; row: HolderRow; hidden: boolean }>) {
  return <>
    {columns.entry ? <td className={clsx(styles.cEntry, styles.num, styles.toEnd, styles.second)}>{hidden ? HIDDEN_AMOUNT : row.averageEntry ?? <NoAverage neverBought={row.neverBought} />}</td> : null}
    {columns.profit ? <td className={clsx(styles.cProfit, styles.num, styles.toEnd)} data-dir={hidden ? undefined : row.profit?.direction}>
      {hidden ? HIDDEN_AMOUNT : row.profit?.text ?? dash}
    </td> : null}
  </>;
}

function MobilePosition({ row, amount, symbol }: Readonly<{ row: HolderRow; amount: string; symbol?: string }>) {
  const unit = symbol;
  const quantity = compactBalance(amount);
  const display = unit && unit.length <= 4 && quantity.length + unit.length <= 9 ? <>{quantity}<span className={styles.balanceUnit}> {unit}</span></> : quantity;
  const { primary, secondary } = holderPosition(row, quantity);
  const description = [row.value, row.averageEntry && "Avg entry " + row.averageEntry + " MC", row.neverBought && NEVER_BOUGHT, row.share && row.share + " of supply", row.profit && "Return " + row.profit.text].filter(Boolean).join(" · ");
  return <CopyValue label="balance" value={unit ? amount + " " + unit : amount} copyValue={amount} description={description}>
    <span><strong>{row.value ? primary : display}</strong>{secondary ? <span data-dir={row.profit?.direction}>{secondary}</span> : row.value && unit && <span>{display}</span>}</span>
  </CopyValue>;
}

/** A balance as `children` draws it, unless it is hidden or not known. */
function HeldFigure({ hidden, missing, children }: Readonly<{ hidden: boolean; missing: boolean; children: ReactNode }>) {
  if (hidden) return <span>{HIDDEN_AMOUNT}</span>;
  return missing ? <span>{dash}</span> : children;
}

function HolderDetails({ symbol, row, open, hidden, balance, decimals }: Readonly<{ symbol?: string; row: HolderRow; open: boolean; hidden: boolean; balance: string; decimals?: number }>) {
  const explorer = useWalletExplorer(row.address);
  // Without the coin's decimals its raw count would read as a balance, so there is no figure.
  const amount = decimals === undefined ? null : atomsGrouped(BigInt(balance), decimals);
  return <td className={styles.holderDetails} data-expanded={open}>
    {explorer && <IconButtonLink size="xs" tone="plain" className={styles.explorer} href={explorer.url}
      aria-label={explorer.label} title={explorer.name} target="_blank" rel="noopener noreferrer">
      <ExternalIcon />
    </IconButtonLink>}
    <span className={styles.balance}><span>Balance </span>
      <HeldFigure hidden={hidden} missing={amount === null}>{amount !== null && <CopyValue label="balance" value={symbol ? amount + " " + symbol : amount} copyValue={amount}>
        {compactBalance(amount)}
      </CopyValue>}</HeldFigure>
    </span>
    <span className={styles.mobilePosition}>
      <HeldFigure hidden={hidden} missing={amount === null && !row.value}>{amount === null ? <strong>{row.value}</strong> : <MobilePosition row={row} symbol={symbol} amount={amount} />}</HeldFigure>
    </span>
    {!hidden && <EntryAndProfit row={row} />}
  </td>;
}

function EntryAndProfit({ row: { averageEntry, neverBought, profit } }: Readonly<{ row: HolderRow }>) {
  const entry = averageEntry ?? (neverBought ? "Received" : null);
  if (!entry && !profit) return null;
  return <div className={styles.extraDetails}>
    {entry && <span>Avg MC <strong>{entry}</strong></span>}
    {profit && <span>Profit <strong>{profit.text}</strong></span>}
  </div>;
}

const dash = <><span aria-hidden="true">&mdash;</span><span className="sr">No figure</span></>;

/**
 * The holder, by the name they chose or the wallet they traded from. Both open a Blast page: the
 * account's profile, or the wallet's own page. The full address copies from the button beside it.
 */
function HolderName({ row }: Readonly<{ row: HolderRow }>) {
  const name = <><AvatarBall name={row.name} toneKey={row.key} src={row.avatar} tone={buyerTone(row.key)} size="xs" decorative /><span>{row.name}</span>{row.verified ? <VerifiedBadge className={uiSlots.verified} /> : null}</>;
  const address = row.address;
  const href = row.path ?? (address ? walletPagePath(address) : null);
  return <>
    {href === null ? <span className={styles.holderName}>{name}</span>
      : <Link className={styles.holderName} href={href} title={row.path ? `@${row.key}` : address ?? undefined}>{name}</Link>}
    {address && <CopyButton className={styles.holderCopy} label={`Copy wallet address for ${row.name}`} title="Copy wallet address"
      onCopy={async () => { await navigator.clipboard.writeText(address); return true; }} />}
  </>;
}
