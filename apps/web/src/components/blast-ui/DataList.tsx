"use client";

import clsx from "clsx";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { agoText, localTime } from "@blast/core/web/format.ts";
import { Virtuoso, type Components } from "react-virtuoso";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { CoinVerifiedMark } from "./CoinVerifiedMark.tsx";
import styles from "./DataList.module.css";
import fade from "./FadeCard.module.css";
import { EmptyState } from "./EmptyState.tsx";
import { SearchIcon, ShareIcon } from "./Icons.tsx";
import { BoardAction } from "./kit/BoardAction.tsx";
import { CopyControl } from "./kit/CopyControl.tsx";
import { FieldBox, FieldBoxInput } from "./kit/Field.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { RetryButton } from "./kit/RetryButton.tsx";
import { Seg, type SegProps } from "./kit/Seg.tsx";
import toolbar from "./kit/Toolbar.module.css";
import { IntentLink } from "./NavigationLink.tsx";
import { RowKeys } from "./row-keys.ts";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "./Skeleton.tsx";

type Tone = "up" | "down" | "claim" | null;

/** Rows in the server's HTML and in the frame before the browser measures its window. */
const FIRST_ROWS = 12;

/** This many rows or fewer never make a third column: three short columns leave the screen under them empty. */
const MANY_ROWS = 18;

const rows: Components<unknown, number, HTMLUListElement> = {
  List: function List({ children, style, ref }) {
    const hydrated = useHydrated();
    return <ul className={styles.rows} style={hydrated ? style : undefined} ref={ref}>{children}</ul>;
  },
  Item: function Item({ children, style, context, "data-index": index, "data-item-index": itemIndex, "data-known-size": size }) {
    const hydrated = useHydrated();
    return <li style={hydrated ? style : undefined} aria-posinset={index + 1} aria-setsize={context}
      data-index={index} data-item-index={itemIndex} data-known-size={size}>{children}</li>;
  },
};

/** On a wide screen a virtual list draws lines of two or three rows. The line is layout only: each record is still one item of the list. */
const lines: Components<unknown, number, HTMLUListElement> = {
  List: function Lined({ children, style, ref }) {
    const hydrated = useHydrated();
    return <ul className={styles.lines} style={hydrated ? style : undefined} ref={ref}>{children}</ul>;
  },
  Item: function Line({ children, style, "data-index": index, "data-known-size": size }) {
    const hydrated = useHydrated();
    return <li role="presentation" style={hydrated ? style : undefined} data-index={index} data-known-size={size}>{children}</li>;
  },
};

/** How many rows stand side by side, as the stylesheet decides it (`--list-columns`). */
function useColumns(list: RefObject<HTMLElement | null>, measure: boolean, length: "one" | "some" | "many"): number {
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const element = list.current;
    if (!measure || !element || typeof ResizeObserver === "undefined") return;
    const read = () => {
      const frame = element.querySelector("[data-slot=data-list]");
      setColumns(frame ? Number(getComputedStyle(frame).getPropertyValue("--list-columns")) || 1 : 1);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, measure, length]);
  return columns;
}

function Lines<T>({ items, itemKey, row, columns }: Pick<DataListProps<T>, "items" | "itemKey" | "row"> & { columns: number }) {
  const starts = Array.from({ length: Math.ceil(items.length / columns) }, (_, line) => line * columns);
  return <Virtuoso data={starts} useWindowScroll components={lines as Components<number, number>} context={items.length}
    initialItemCount={Math.min(starts.length, FIRST_ROWS)} increaseViewportBy={480}
    computeItemKey={(_, start) => itemKey(items[start]!)}
    itemContent={(_, start) => <div className={styles.line} role="presentation">
      {/* react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- One long list: a line of its own `<ul>` would start a new list every two records. */}
      {items.slice(start, start + columns).map((item, place) => <div aria-posinset={start + place + 1} aria-setsize={items.length} data-item-index={start + place} key={itemKey(item)} role="listitem">{row(item)}</div>)}
    </div>} />;
}

function Rows<T>({ items, itemKey, row, virtual, columns }: Pick<DataListProps<T>, "items" | "itemKey" | "row" | "virtual"> & { columns: number }) {
  const hydrated = useHydrated();
  if (virtual && hydrated && columns > 1) return <Lines columns={columns} itemKey={itemKey} items={items} row={row} />;
  if (virtual && hydrated && typeof ResizeObserver !== "undefined") {
    return <Virtuoso data={items} useWindowScroll components={rows as Components<T, number>} context={items.length}
      initialItemCount={Math.min(items.length, FIRST_ROWS)} increaseViewportBy={480}
      computeItemKey={(_, item) => itemKey(item)} itemContent={(_, item) => row(item)} />;
  }
  const shown = virtual && !hydrated ? items.slice(0, FIRST_ROWS) : items;
  return <ul className={styles.rows}>{shown.map((item, index) => <li data-item-index={index} key={itemKey(item)}>{row(item)}</li>)}</ul>;
}

export type DataListProps<T> = Readonly<{
  /** What the list holds, for assistive tech and its loading message: "Positions". */
  label: string;
  items: readonly T[];
  itemKey: (item: T) => string;
  /** One {@link DataRow}. */
  row: (item: T) => ReactNode;
  /** The two column names, over the names and over the figures. An empty second name: these rows have no figure. None for rows that each say what they are. A third names the figures on a narrow list, for rows with a `result`. */
  columns?: readonly [string, string, string?];
  /** Search, always first in the toolbar: `placeholder` names what it searches, for assistive tech. Without `onChange` it holds its place while the list loads. */
  search?: Readonly<{ placeholder: string; value?: string; onChange?: (text: string) => void }>;
  /** The list's one switch (Buys or Sells), at the end of the toolbar: a `Seg` with at most three choices. */
  filter?: ReactNode;
  /** Every row keeps a place for one action at its end, so the figures line up with and without it: an icon, a button of one short `word` (Buy, Claim), or a `wide` one (Following). */
  action?: boolean | "word" | "wide";
  /** The first read is still out: rows in their final shape. */
  pending?: boolean;
  /** The few rows of a section that shows only its first ones: as tall as those rows, this many while they load. */
  short?: number;
  /** Its rows came after the page opened: a `short` list stays as tall as it was while they loaded, so nothing under it moves. */
  kept?: boolean;
  /** The message in the frame when there is no row: an `EmptyState`. */
  empty?: ReactNode;
  /** There is no row to search or switch between: the message stands alone, without toolbar or column names. Known without it for a list with no switch. */
  nothing?: boolean;
  /** Under the last row: the next page or what is folded away. */
  end?: ReactNode;
  /** For a list with no fixed length: only the rows near the screen are drawn. */
  virtual?: boolean;
  /** A few rows inside a panel that already names them: no card, no column names, as tall as its rows. */
  inset?: boolean;
}>;

function Search({ placeholder, value = "", onChange }: NonNullable<DataListProps<never>["search"]>) {
  return <FieldBox size="md" className={clsx(toolbar.control, styles.search)}>
    <SearchIcon />
    <FieldBoxInput aria-label={placeholder} type="search" placeholder="Search" readOnly={!onChange}
      value={value} onChange={event => onChange?.(event.currentTarget.value)} />
  </FieldBox>;
}

/** Search first, then the one switch. No bar when a list has neither. */
function Bar({ search, filter }: Pick<DataListProps<never>, "search" | "filter">) {
  if (!search && !filter) return null;
  return <div className={styles.bar}>
    {search ? <Search {...search} /> : null}
    {filter}
  </div>;
}

/** What a row made: "+$1.12M · +1,245%". Beside a long name on a narrow phone the percent speaks alone; the row's sheet has both. */
export function RowGain({ usd, pct }: Readonly<{ usd: ReactNode; pct?: ReactNode }>) {
  return pct ? <><span className={styles.wide}>{usd}{" · "}</span>{pct}</> : usd;
}

/** When a row happened: "now", "2m ago", or without `now` its time of day, "19:14", for rows whose day is said over them. The whole time shows on hover. */
export function RowTime({ at, now }: Readonly<{ at: number; now?: number }>) {
  if (!Number.isFinite(at)) return null;
  const iso = new Date(at).toISOString();
  return <time dateTime={iso} title={iso.slice(0, 19).replace("T", " ") + " UTC"}>{now === undefined ? localTime(at) : agoText(at, now)}</time>;
}

/** The day the rows under it happened, in a list with no end. */
export function ListDay({ children }: Readonly<{ children: ReactNode }>) {
  return <p className={styles.day}>{children}</p>;
}

/** A search or a switch that leaves no row. */
export function NoMatches({ what, onClear }: Readonly<{ what: string; onClear?: () => void }>) {
  return <EmptyState icon={<SearchIcon />} role="status" title={"No matching " + what}
    action={onClear ? <KitButton size="sm" onClick={onClear}>Clear search</KitButton> : undefined} />;
}

/** Under rows that are there, when some could not be read: `text` says which. */
export function MissingRows({ text = "Some rows couldn’t load.", retry }: Readonly<{ text?: string; retry: () => unknown }>) {
  return <><span role="status">{text}</span><RetryButton line retry={retry} /></>;
}

/** The one switch beside a list's search. */
export function ListSwitch<V extends string>(props: Readonly<Pick<SegProps<V>, "items" | "value" | "onValueChange" | "disabled"> & { "aria-label": string }>) {
  return <Seg className={toolbar.control} fit tight {...props} />;
}

/** The two names, said again over each further column of rows on a wide screen. */
function Head({ columns: [name, figure, narrow] }: Readonly<{ columns: NonNullable<DataListProps<never>["columns"]> }>) {
  return <div className={styles.heads}>
    {[0, 1, 2].map(column => <div aria-hidden={column > 0 || undefined} className={styles.head} key={column}>
      <span>{name}</span>
      <span className={narrow && styles.roomy}>{figure}</span>
      {narrow ? <span className={styles.tight}>{narrow}</span> : null}
    </div>)}
  </div>;
}

function PendingRows({ label, count, figures, button }: Readonly<{ label: string; count: number; figures: boolean; button: boolean }>) {
  return <SkeletonRegion label={"Loading " + label.toLowerCase()}>
    <div aria-hidden="true" className={clsx("k-sk-visual", styles.rows)}>
      {Array.from({ length: count }, (_, index) => <div className={styles.row} key={index}>
        <SkeletonBox />
        <span className={styles.main}>
          <span className={styles.name}><SkeletonText>Ticker</SkeletonText></span>
          <span className={styles.sub}><SkeletonText>Second line</SkeletonText></span>
        </span>
        {figures ? <span className={styles.figure}>
          <span className={styles.value}><SkeletonText>$0,000.00</SkeletonText></span>
          <span className={styles.note}><SkeletonText>+00.0%</SkeletonText></span>
        </span> : null}
        {button ? <span className={styles.action}><SkeletonBox className={styles.button} /></span> : null}
      </div>)}
    </div>
  </SkeletonRegion>;
}

/** The records, or the words that stand for none. */
function Body<T>({ empty, ...rows }: Readonly<{ empty?: ReactNode }> & Parameters<typeof Rows<T>>[0]) {
  return rows.items.length ? <Rows {...rows} /> : <div className={styles.empty}>{empty}</div>;
}

/** One record alone takes the whole line: half a card with nothing in it reads as a hole. */
function howMany(rows: number) {
  if (rows > MANY_ROWS) return "many";
  return rows === 1 ? "one" : "some";
}

/** A list inside a card, or one record alone, never stands in columns. */
const oneColumn = (inset: boolean, amount: ReturnType<typeof howMany>) => inset || amount === "one" || undefined;

/** How many rows stand in while the first ones load. */
const pendingCount = (short: number | undefined, inset: boolean) => short ?? (inset ? 1 : 5);

/** Whether an empty list was never filtered or searched: there is nothing to show at all. */
const untouched = ({ nothing, filter, search }: Pick<DataListProps<never>, "nothing" | "filter" | "search">) => nothing ?? (!filter && !search?.value);

/** The frame of a list with a toolbar or a switch that has nothing in it. */
const bareFrame = (bare: boolean, tools: boolean) => (bare && tools) || undefined;

/** A list with a height of its own, and whether it keeps that once its rows are here. */
const shortness = (short: number | undefined, kept: boolean) => !short ? undefined : kept ? "kept" : "";

/**
 * The one list of Blast's data (Jose, 2026-12-22: "a table, we should reuse as much as we can").
 * Search, one switch, two column names, then rows of one height: a mark, a name over one line, a
 * figure over one line, and one action. The frame is as tall as five rows whether they are
 * loading, few or none, so switching a tab or a filter moves nothing under it.
 *
 * It draws what it is given. The screen owns the reads, the search and the order.
 */
export function DataList<T>({ label, items, itemKey, row, columns, search, filter, action = false, pending = false, empty, end, virtual, inset = false, short, kept = false, nothing }: DataListProps<T>) {
  const keys = useRef<() => readonly string[]>(() => []);
  useLayoutEffect(() => { keys.current = () => items.map(itemKey); }, [items, itemKey]);
  const blank = !pending && !items.length;
  const bare = blank && untouched({ nothing, filter, search });
  const list = useRef<HTMLElement>(null);
  const amount = howMany(items.length);
  const across = useColumns(list, Boolean(virtual) && !inset, amount);
  return <section aria-label={label} className={styles.list} data-one-column={oneColumn(inset, amount)} ref={list}>
    {bare ? null : <Bar filter={filter} search={search} />}
    <div className={inset ? styles.inset : clsx("k-card", fade.surface, styles.frame)} data-action={action || undefined} data-bare={bareFrame(bare, !!(search || filter))} data-many={amount === "many" || undefined} data-short={shortness(short, kept)} data-slot="data-list">
      {inset || !columns || blank ? null : <Head columns={columns} />}
      {pending ? <PendingRows button={typeof action === "string"} count={pendingCount(short, inset)} figures={columns?.[1] !== ""} label={label} />
        : <Body empty={empty} items={items} itemKey={itemKey} row={row} virtual={virtual} columns={across} />}
      {end ? <RowKeys value={keys}><div className={styles.end}>{end}</div></RowKeys> : null}
    </div>
  </section>;
}

export type DataRowProps = Readonly<{
  /** A 40px coin mark or avatar. */
  mark?: ReactNode;
  name: string;
  /** Blast checked who is behind the coin, its `community` is the real one, or the `account` has a linked X. */
  verified?: boolean | "account" | "community";
  /** Not seen before this visit: a dot beside the name. */
  isNew?: boolean;
  /** Beside the name: copies the coin's or wallet's whole address and shows it on hover. */
  copy?: Readonly<{ value: string; label: string }>;
  /** What happened, in its colour, before the second line: Bought, Sold, Claimed. */
  tag?: Readonly<{ text: string; tone: Tone }>;
  sub?: ReactNode;
  /** The row's figure. Left out in a list without a second column. */
  value?: ReactNode;
  tone?: Tone;
  note?: ReactNode;
  noteTone?: Tone;
  /**
   * What the row made, in place of `note`. It stands under the value; on a narrow list it is the figure itself, in dollars
   * over its percent, and `under` (what the coin is worth) goes under the name.
   */
  result?: Readonly<{ usd: ReactNode; pct?: ReactNode; under: ReactNode; /** There is no result: `usd` says why, quietly. */ missing?: boolean }>;
  /** Where the row goes. */
  href?: string;
  /** Or what it opens: a sheet about this row. */
  onOpen?: () => void;
  /** Or a choice between the rows, with the one chosen now marked. */
  onSelect?: () => void;
  selected?: boolean;
  /** The whole name on hover, when the row shows a short one. */
  title?: string;
  /** What the row's link is called for assistive tech, when two rows may share a name: "Alex @alex". Starts with the name. */
  label?: string;
  /** One quiet button just before the figures of a `result`: its PnL card. On a narrow list the result itself is that button. */
  beside?: ReactNode;
  action?: ReactNode;
}>;

function RowName({ name, title, label, href, onOpen, onSelect, selected = false }: Pick<DataRowProps, "name" | "title" | "label" | "href" | "onOpen" | "onSelect" | "selected">) {
  if (onSelect) return <BoardAction aria-pressed={selected} className={styles.open} onClick={onSelect} surface="plain" title={title}>{name}</BoardAction>;
  if (onOpen) return <BoardAction aria-haspopup="dialog" className={styles.open} onClick={onOpen} surface="plain" title={title}>{name}</BoardAction>;
  if (href) return <IntentLink aria-label={label} className={styles.open} href={href} title={title}>{name}</IntentLink>;
  return <span className={styles.text} title={title}>{name}</span>;
}

/** The result's two parts. On a narrow list the second is a pill with the share mark when it opens the card. */
function RowResult({ usd, pct, missing, card }: Pick<NonNullable<DataRowProps["result"]>, "usd" | "pct" | "missing"> & Readonly<{ card: boolean }>) {
  return <>
    <span className={missing ? undefined : styles.usd}>{usd}</span>
    {pct ? <span className={styles.roomy}>{" · "}</span> : null}
    {pct || card ? <span className={clsx(card && styles.pill)}>
      {card ? <ShareIcon className={styles.tight} /> : null}
      {pct ?? <span className={styles.tight}>PnL card</span>}
    </span> : null}
  </>;
}

function RowFigure({ value, tone, note, noteTone, result, card }: Pick<DataRowProps, "value" | "tone" | "note" | "noteTone" | "result"> & Readonly<{ card: boolean }>) {
  return <span className={styles.figure} data-result={result ? "" : undefined}>
    <span className={styles.value} data-tone={tone ?? undefined}>{value}</span>
    {result ? <span className={styles.note} data-tone={noteTone ?? undefined}><RowResult card={card} missing={result.missing} pct={result.pct} usd={result.usd} /></span> : null}
    {note ? <span className={styles.note} data-tone={noteTone ?? undefined}>{note}</span> : null}
  </span>;
}

/** The line under the name. A row with a `result` says there on a narrow list what the coin is worth. */
function RowLine({ tag, sub, result }: Pick<DataRowProps, "tag" | "sub" | "result">) {
  return <>
    {result ? <span className={clsx(styles.sub, styles.tight)}>{result.under}</span> : null}
    {tag || sub ? <span className={clsx(styles.sub, result && styles.roomy)}>
      {tag ? <b data-tone={tag.tone ?? undefined}>{tag.text}</b> : null}
      {tag && sub ? " · " : null}
      {sub}
    </span> : null}
  </>;
}

/** One row of a {@link DataList}. The name presses and its hit area covers the row; copy, the button beside the figures and the action keep their own. */
export function DataRow({ mark, name, verified = false, isNew = false, copy, tag, sub, value, tone, note, noteTone, result, href, onOpen, onSelect, selected, title, label, beside, action }: DataRowProps) {
  return <div className={styles.row} data-selected={selected || undefined} data-slot="data-row">
    {mark}
    <span className={styles.main}>
      <span className={styles.name}>
        <RowName name={name} title={title} label={label} href={href} onOpen={onOpen} onSelect={onSelect} selected={selected} />
        {verified ? <CoinVerifiedMark account={verified === "account"} community={verified === "community"} /> : null}
        {isNew ? <span className={styles.new}><span className="sr-only">New</span></span> : null}
        {copy ? <CopyControl aria-label={copy.label} className={styles.copy} size="row" value={copy.value} /> : null}
      </span>
      <RowLine result={result} sub={sub} tag={tag} />
    </span>
    {value === undefined ? null : <span className={styles.figures}>
      {beside ? <span className={styles.beside}>{beside}</span> : null}
      <RowFigure card={Boolean(beside)} note={note} noteTone={noteTone} result={result} tone={tone} value={value} />
    </span>}
    {action ? <span className={styles.action}>{action}</span> : null}
  </div>;
}
