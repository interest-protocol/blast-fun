"use client";

import clsx from "clsx";
import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { ago } from "@blast/core/web/format.ts";
import { Virtuoso, type Components } from "react-virtuoso";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { CoinVerifiedMark } from "./CoinVerifiedMark.tsx";
import styles from "./DataList.module.css";
import fade from "./FadeCard.module.css";
import { EmptyState } from "./EmptyState.tsx";
import { SearchIcon } from "./Icons.tsx";
import { BoardAction } from "./kit/BoardAction.tsx";
import { CopyControl } from "./kit/CopyControl.tsx";
import { FieldBox, FieldBoxInput } from "./kit/Field.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { Seg, type SegProps } from "./kit/Seg.tsx";
import toolbar from "./kit/Toolbar.module.css";
import { IntentLink } from "./NavigationLink.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "./Skeleton.tsx";

type Tone = "up" | "down" | "claim" | null;

/** Rows in the server's HTML and in the frame before the browser measures its window. */
const FIRST_ROWS = 12;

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

function Rows<T>({ items, itemKey, row, virtual }: Pick<DataListProps<T>, "items" | "itemKey" | "row" | "virtual">) {
  const hydrated = useHydrated();
  if (virtual && hydrated && typeof ResizeObserver !== "undefined") {
    return <Virtuoso data={items} useWindowScroll components={rows as Components<T, number>} context={items.length}
      initialItemCount={Math.min(items.length, FIRST_ROWS)} increaseViewportBy={480}
      computeItemKey={(_, item) => itemKey(item)} itemContent={(_, item) => row(item)} />;
  }
  const shown = virtual && !hydrated ? items.slice(0, FIRST_ROWS) : items;
  return <ul className={styles.rows}>{shown.map(item => <li key={itemKey(item)}>{row(item)}</li>)}</ul>;
}

export type DataListProps<T> = Readonly<{
  /** What the list holds, for assistive tech and its loading message: "Positions". */
  label: string;
  items: readonly T[];
  itemKey: (item: T) => string;
  /** One {@link DataRow}. */
  row: (item: T) => ReactNode;
  /** The two column names, over the names and over the figures. */
  columns: readonly [string, string];
  /** Search, always first in the toolbar: `placeholder` names what it searches, for assistive tech. Without `onChange` it holds its place while the list loads. */
  search?: Readonly<{ placeholder: string; value?: string; onChange?: (text: string) => void }>;
  /** The list's one switch (Open or Closed), at the end of the toolbar: a `Seg` with at most three choices. */
  filter?: ReactNode;
  /** Every row keeps a place for one action at its end, so the figures line up with and without it. */
  action?: boolean;
  /** The first read is still out: rows in their final shape. */
  pending?: boolean;
  /** The message in the frame when there is no row: an `EmptyState`. */
  empty?: ReactNode;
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

/** What a row made: "+$1.12M · +1,245%". Beside a long name on a narrow phone the percent speaks alone; the row's sheet has both. */
export function RowGain({ usd, pct }: Readonly<{ usd: ReactNode; pct?: ReactNode }>) {
  return pct ? <><span className={styles.wide}>{usd}{" · "}</span>{pct}</> : usd;
}

/** When a row happened: "now", "2m ago". The whole time shows on hover. */
export function RowTime({ at, now }: Readonly<{ at: number; now: number }>) {
  if (!Number.isFinite(at)) return null;
  const age = ago(at, now);
  const iso = new Date(at).toISOString();
  return <time dateTime={iso} title={iso.slice(0, 19).replace("T", " ") + " UTC"}>{age === "now" ? age : age + " ago"}</time>;
}

/** A search or a switch that leaves no row. */
export function NoMatches({ what, onClear }: Readonly<{ what: string; onClear?: () => void }>) {
  return <EmptyState compact icon={<SearchIcon />} role="status" title={"No matching " + what}
    action={onClear ? <KitButton size="sm" onClick={onClear}>Clear search</KitButton> : undefined} />;
}

/** Under rows that are there, when some could not be read: `text` says which. */
export function MissingRows({ text = "Some rows could not load.", retry }: Readonly<{ text?: string; retry: () => void }>) {
  return <><span role="status">{text}</span><KitButton size="sm" variant="line" onClick={retry}>Try again</KitButton></>;
}

/** The one switch beside a list's search. */
export function ListSwitch<V extends string>(props: Readonly<Pick<SegProps<V>, "items" | "value" | "onValueChange" | "disabled"> & { "aria-label": string }>) {
  return <Seg className={toolbar.control} fit tight touch {...props} />;
}

function PendingRows({ label, count }: Readonly<{ label: string; count: number }>) {
  return <SkeletonRegion label={"Loading " + label.toLowerCase()}>
    <div aria-hidden="true" className="k-sk-visual">
      {Array.from({ length: count }, (_, index) => <div className={styles.row} key={index}>
        <SkeletonBox />
        <span className={styles.main}>
          <span className={styles.name}><SkeletonText>Ticker</SkeletonText></span>
          <span className={styles.sub}><SkeletonText>Second line</SkeletonText></span>
        </span>
        <span className={styles.figure}>
          <span className={styles.value}><SkeletonText>$0,000.00</SkeletonText></span>
          <span className={styles.note}><SkeletonText>+00.0%</SkeletonText></span>
        </span>
      </div>)}
    </div>
  </SkeletonRegion>;
}

const rowsIn = (list: Element | null) => [...list?.querySelectorAll('[data-slot="data-row"]') ?? []];

/**
 * A press under the rows that brings more of them: the keyboard goes on at the first new row, since the button
 * may leave with the last page. A reader who moved on keeps their place.
 */
function useNewRowsFocus(count: number) {
  const pressed = useRef<Readonly<{ button: Element; list: Element; last: Element | undefined; count: number }> | null>(null);
  useEffect(() => {
    const from = pressed.current;
    if (!from?.last || count <= from.count) return;
    const { button, last, list } = from;
    pressed.current = null;
    const frame = window.requestAnimationFrame(() => {
      if (document.activeElement !== button && document.activeElement !== document.body) return;
      const rows = rowsIn(list);
      const target = rows.slice(rows.indexOf(last) + 1).map(row => row.querySelector<HTMLElement>("a, button")).find(Boolean);
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [count]);
  return (event: MouseEvent<HTMLElement>) => {
    const button = (event.target as Element).closest("button");
    const list = event.currentTarget.parentElement;
    if (!button || !list || document.activeElement !== button) return;
    pressed.current = { button, list, last: rowsIn(list).at(-1), count };
  };
}

/**
 * The one list of Blast's data (Jose, 2026-12-22: "a table, we should reuse as much as we can").
 * Search, one switch, two column names, then rows of one height: a mark, a name over one line, a
 * figure over one line, and one action. The frame is as tall as five rows whether they are
 * loading, few or none, so switching a tab or a filter moves nothing under it.
 *
 * It draws what it is given. The screen owns the reads, the search and the order.
 */
export function DataList<T>({ label, items, itemKey, row, columns, search, filter, action = false, pending = false, empty, end, virtual, inset = false }: DataListProps<T>) {
  const onEndPress = useNewRowsFocus(items.length);
  return <section aria-label={label} className={styles.list}>
    {search || filter ? <div className={styles.bar}>
      {search ? <Search {...search} /> : null}
      {filter}
    </div> : null}
    <div className={inset ? styles.inset : clsx("k-card", fade.surface, styles.frame)} data-action={action || undefined} data-slot="data-list">
      {inset ? null : <div className={styles.head}><span>{columns[0]}</span><span>{columns[1]}</span></div>}
      {pending ? <PendingRows count={inset ? 1 : 5} label={label} />
        : items.length ? <Rows items={items} itemKey={itemKey} row={row} virtual={virtual} />
        : <div className={styles.empty}>{empty}</div>}
      {end ? <div className={styles.end} onClickCapture={onEndPress}>{end}</div> : null}
    </div>
  </section>;
}

export type DataRowProps = Readonly<{
  /** A 40px coin mark or avatar. */
  mark?: ReactNode;
  name: string;
  /** Blast checked who is behind the coin. */
  verified?: boolean;
  /** Beside the name: copies the coin's or wallet's whole address and shows it on hover. */
  copy?: Readonly<{ value: string; label: string }>;
  /** What happened, in its colour, before the second line: Bought, Sold, Claimed. */
  tag?: Readonly<{ text: string; tone: Tone }>;
  sub?: ReactNode;
  value: ReactNode;
  tone?: Tone;
  note?: ReactNode;
  noteTone?: Tone;
  /** Where the row goes. */
  href?: string;
  /** Or what it opens: a sheet about this row. */
  onOpen?: () => void;
  /** Or a choice between the rows, with the one chosen now marked. */
  onSelect?: () => void;
  selected?: boolean;
  /** The whole name on hover, when the row shows a short one. */
  title?: string;
  action?: ReactNode;
}>;

function RowName({ name, title, href, onOpen, onSelect, selected = false }: Pick<DataRowProps, "name" | "title" | "href" | "onOpen" | "onSelect" | "selected">) {
  if (onSelect) return <BoardAction aria-pressed={selected} className={styles.open} onClick={onSelect} surface="plain" title={title}>{name}</BoardAction>;
  if (onOpen) return <BoardAction aria-haspopup="dialog" className={styles.open} onClick={onOpen} surface="plain" title={title}>{name}</BoardAction>;
  if (href) return <IntentLink className={styles.open} href={href} title={title}>{name}</IntentLink>;
  return <span className={styles.text} title={title}>{name}</span>;
}

/** One row of a {@link DataList}. The name presses and its hit area covers the row; copy and the action keep their own. */
export function DataRow({ mark, name, verified = false, copy, tag, sub, value, tone, note, noteTone, href, onOpen, onSelect, selected, title, action }: DataRowProps) {
  return <div className={styles.row} data-selected={selected || undefined} data-slot="data-row">
    {mark}
    <span className={styles.main}>
      <span className={styles.name}>
        <RowName name={name} title={title} href={href} onOpen={onOpen} onSelect={onSelect} selected={selected} />
        {verified ? <CoinVerifiedMark /> : null}
        {copy ? <CopyControl aria-label={copy.label} className={styles.copy} size="row" value={copy.value} /> : null}
      </span>
      {tag || sub ? <span className={styles.sub}>
        {tag ? <b data-tone={tag.tone ?? undefined}>{tag.text}</b> : null}
        {tag && sub ? " · " : null}
        {sub}
      </span> : null}
    </span>
    <span className={styles.figure}>
      <span className={styles.value} data-tone={tone ?? undefined}>{value}</span>
      {note ? <span className={styles.note} data-tone={noteTone ?? undefined}>{note}</span> : null}
    </span>
    {action ? <span className={styles.action}>{action}</span> : null}
  </div>;
}
