"use client";

import clsx from "clsx";
import { useId, useState, type ReactNode } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { ButtonBase } from "../../ButtonBase.tsx";
import { ArrowDownIcon, ArrowUpIcon } from "../../Icons.tsx";
import { ControlChevron } from "../../ControlChevron.tsx";
import { SkeletonRows, SkeletonText } from "../../Skeleton.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { HIGH_HOLDER_BPS } from "./coin-risk-card.ts";
import { PersonCell, PersonSkeleton } from "./PersonCell.tsx";
import { ServiceTag } from "./ServiceTag.tsx";
import { ALL_FACTS, dollars, factsOf, latelyText, profitText, spanText, stillHolds, supplyText, widened, type PeopleFacts, type PeopleSort, type PersonRow, type SortOrder } from "./people.ts";
import styles from "./PeopleTable.module.css";

/** `recent`: whoever traded in the latest swaps, by volume, on a coin whose older ones Blast does not have. */
export type PeopleKind = "holders" | "traders" | "recent";
export type PeopleOrder = Readonly<{ by: PeopleSort; order: SortOrder; change: (by: PeopleSort) => void; /** The columns the whole list can be sorted by. */ can: ReadonlySet<PeopleSort> }>;

type Column = Readonly<{ key: PeopleSort | "now" | "volume" | "trades"; label: string; title?: string; start?: boolean; fact?: keyof PeopleFacts }>;
const COLUMNS: Readonly<Record<PeopleKind, readonly Column[]>> = {
  holders: [
    { key: "value", label: "Value" },
    { key: "share", label: "Supply", title: "Share of the coin’s supply" },
    { key: "profit", label: "Profit", title: "What they made or lost on this coin, sold and still held, before trading app fees", fact: "profit" },
    { key: "buy", label: "Avg buy MC", title: "The coin’s market cap at their average buy", fact: "buy" },
    { key: "held", label: "Held for", title: "How long they have held without selling out", fact: "held" },
    { key: "lately", label: "Lately", title: "Their last trade", start: true, fact: "lately" },
  ],
  traders: [
    { key: "profit", label: "Profit", title: "What they made or lost on this coin, sold and still held, before trading app fees" },
    { key: "bought", label: "Bought", title: "What they paid, and the coin’s market cap at their average buy" },
    { key: "sold", label: "Sold", title: "What they got back, and the coin’s market cap at their average sell" },
    { key: "now", label: "Now", title: "How much of what they bought they still hold", start: true },
  ],
  recent: [
    { key: "volume", label: "Volume", title: "What they bought and sold in these swaps" },
    { key: "bought", label: "Bought", title: "What they bought in these swaps" },
    { key: "sold", label: "Sold", title: "What they sold in these swaps" },
    { key: "trades", label: "Trades", title: "How many of these swaps were theirs" },
  ],
};

const dash = <><span aria-hidden="true">—</span><span className="sr-only">Not known</span></>;

/**
 * Everybody in one coin: its holders, or its traders by profit. One row in both, with the columns that answer its own
 * question. Wide lists line the figures up and sort by a press on a column's name; under 44rem the same facts fold into
 * two lines. Pressing a row opens that trader.
 */
export function PeopleTable({ kind, label, rows, own = null, order, now, observe, stale = false, facts: known, openGroups = false, scope }: Readonly<{
  kind: PeopleKind; label: string; rows: readonly PersonRow[];
  /** The viewer's own row, kept over the list with its place in it. */
  own?: PersonRow | null;
  order?: PeopleOrder;
  /** The time the ages are told at; 0 while it is not known. */
  now: number;
  observe?: (row: HTMLElement | null) => (() => void) | undefined;
  /** The newest read failed: these rows are from the one before. */
  stale?: boolean;
  /** Which figures the source always answers. Left out: whatever some row has. */
  facts?: PeopleFacts;
  /** Shows every wallet of each group from the start. */
  openGroups?: boolean;
  /** What the figures cover, where that is not all of it. */
  scope?: string;
}>) {
  const answered = known ?? factsOf(rows);
  const [settled, setSettled] = useState(answered);
  const facts = widened(settled, answered);
  if (facts !== settled) setSettled(facts);
  const columns = COLUMNS[kind].filter(({ fact }) => !fact || facts[fact]);
  const shape = { "data-kind": kind, "data-profit": facts.profit || undefined, "data-buy": facts.buy || undefined, "data-held": facts.held || undefined, "data-lately": facts.lately || undefined };
  return <div className={styles.people} {...shape} data-stale={stale || undefined}>
    {scope && <p className={styles.scope}>{scope}</p>}
    <Head kind={kind} columns={columns} order={order} />
    {own && <div className={styles.list}><Row as="div" kind={kind} row={own} columns={columns} now={now} pinned /></div>}
    <ol className={styles.list} aria-label={label}>
      {rows.map(row => row.group
        ? <OwnerRows key={row.key + openGroups} {...row.group} defaultOpen={openGroups} kind={kind} row={row} columns={columns} now={now} observe={observe} />
        : <Row as="li" key={row.key} kind={kind} row={row} columns={columns} now={now} observe={observe} />)}
    </ol>
  </div>;
}

function Head({ kind, columns, order }: Readonly<{ kind: PeopleKind; columns: readonly Column[]; order?: PeopleOrder }>) {
  return <div className={styles.head} role="group" aria-label="Sort by">
    <span className={styles.rank} aria-hidden="true">#</span>
    <span className={styles.who} aria-hidden="true">{kind === "holders" ? "Holder" : "Trader"}</span>
    {columns.map(column => <span key={column.key} className={clsx(styles[column.key], !column.start && styles.end)} title={column.title}><SortName column={column} order={order} /></span>)}
  </div>;
}

const sorts = (order: PeopleOrder, key: Column["key"]): key is PeopleSort => (order.can as ReadonlySet<string>).has(key);

function SortName({ column: { key, label }, order }: Readonly<{ column: Column; order?: PeopleOrder }>) {
  if (!order || !sorts(order, key)) return <span aria-hidden="true">{label}</span>;
  const on = order.by === key;
  const Arrow = on && order.order === "asc" ? ArrowUpIcon : ArrowDownIcon;
  return <ButtonBase className={styles.sort} aria-pressed={on} aria-label={`${label}${on ? order.order === "desc" ? ", highest first" : ", lowest first" : ""}`} onClick={() => order.change(key)}>
    {label}<Arrow size={12} />
  </ButtonBase>;
}

type RowProps = Readonly<{ as: "li" | "div"; kind: PeopleKind; row: PersonRow; columns: readonly Column[]; now: number; pinned?: boolean; /** A likely owner's other wallet, under their first. */ member?: boolean; group?: ReactNode; id?: string; hidden?: boolean; observe?: (row: HTMLElement | null) => (() => void) | undefined }>;

/** One likely owner on one row, their other wallets behind it until asked for. */
function OwnerRows({ shareBps, others, defaultOpen, ...line }: NonNullable<PersonRow["group"]> & Omit<RowProps, "as" | "pinned" | "member" | "group"> & Readonly<{ defaultOpen: boolean }>) {
  const [open, setOpen] = useState(defaultOpen);
  // Their other wallet's own share is on the page, so the joint one would give the viewer's away.
  const own = [line.row, ...others].some(row => row.own === true), { amountsHidden } = useShellPrefs();
  const id = useId(), share = amountsHidden && own ? null : supplyText({ shareBps }), words = `+${others.length} ${others.length === 1 ? "wallet" : "wallets"}`;
  return <>
    <Row as="li" {...line} group={<ButtonBase className={styles.group} aria-expanded={open} aria-controls={others.map((_, i) => id + i).join(" ")} onClick={() => setOpen(!open)}
      title={`Likely the same owner: ${others.length + 1} wallets${share ? ` that hold ${share} together` : ""}`}>
      {words}{share && <span> · {share}<span className="sr-only"> together</span></span>}<ControlChevron />
    </ButtonBase>} />
    {others.map((row, i) => <Row as="li" key={row.key} id={id + i} hidden={!open} member {...line} row={row} />)}
  </>;
}

function Row({ as: Tag, kind, row, columns, now, pinned = false, member = false, group, id, hidden: folded, observe }: RowProps) {
  const { amountsHidden } = useShellPrefs();
  const hidden = amountsHidden && row.own === true;
  return <Tag ref={observe} id={id} hidden={folded} className={styles.row} data-stat={row.wallet ?? `place-${row.rank}`} data-own={pinned || undefined} data-member={member || undefined}>
    <span className={styles.rank}><span className="sr-only">{row.rank === null ? "Not ranked" : "Place "}</span>{row.rank?.toLocaleString("en-US") ?? <span aria-hidden="true">—</span>}</span>
    <span className={styles.who}><PersonCell whole wallet={row.wallet} profile={row.profile} name={pinned ? "You" : row.name} tags={row.tags} tagged={row.tagged} /><ServiceTag service={row.service} />{group}</span>
    {columns.map(({ key, label, start }) => <span key={key} className={clsx(styles[key], !start && styles.end)}>
      <span className="sr-only">{label} </span>{hidden ? HIDDEN_AMOUNT : member && key === "lately" ? <span className={styles.quiet}>{SAME_OWNER}</span> : CELLS[key](row, now)}
    </span>)}
    {!hidden && <span className={styles.line}>{pinned && row.rank !== null && `#${row.rank.toLocaleString("en-US")} · `}{member ? [supplyText(row), SAME_OWNER].filter(Boolean).join(" · ") : lineOf(kind, row, now)}</span>}
  </Tag>;
}

const SAME_OWNER = "Likely same owner";

/** The quieter second line of a narrow row: what the columns it has no room for say. */
function lineOf(kind: PeopleKind, row: PersonRow, now: number): string {
  if (kind === "recent") return ([["Bought", row.boughtUsd], ["Sold", row.soldUsd]] as const).flatMap(([did, usd]) => usd && usd !== "0" ? [`${did} ${dollars(usd)}`] : []).join(" · ");
  const parts = kind === "holders"
    ? [supplyText(row), latelyText(row, now) ?? (row.buyCapUsd && "avg buy " + dollars(row.buyCapUsd))]
    : [row.boughtUsd && "Bought " + dollars(row.boughtUsd), stillHolds(row)?.toLowerCase()];
  return parts.filter(Boolean).join(" · ");
}

/** What each column says of a row; `now` is 0 until the clock runs in the browser. */
const CELLS: Readonly<Record<Column["key"], (row: PersonRow, now: number) => ReactNode>> = {
  value: row => <b title={row.amount ?? undefined}>{dollars(row.valueUsd) ?? dash}</b>,
  // A service wallet (a burn address, Blast's own) is tagged, not warned about.
  share: row => <span data-high={(!row.service && (row.shareBps ?? 0) >= HIGH_HOLDER_BPS) || undefined}>{supplyText(row) ?? dash}</span>,
  profit: row => <Profit row={row} />,
  buy: row => row.received ? dash : dollars(row.buyCapUsd) ?? dash,
  held: ({ heldSinceMs: since }, now) => since === null || !now ? dash : <time dateTime={new Date(since).toISOString()} title={"Since " + new Date(since).toLocaleString()}>{spanText(now - since)}</time>,
  lately: (row, now) => latelyText(row, now) ?? dash,
  bought: row => <Side usd={row.boughtUsd} cap={row.buyCapUsd} />,
  sold: row => <Side usd={row.soldUsd} cap={row.sellCapUsd} />,
  now: row => stillHolds(row) ?? dash,
  volume: row => <b>{dollars(row.recent?.volumeUsd ?? null) ?? dash}</b>,
  trades: row => row.recent ? <>{row.recent.trades}<span className={styles.unit}> {row.recent.trades === 1 ? "trade" : "trades"}</span></> : dash,
};

const PARTIAL = "Blast doesn’t have all of this wallet’s trades and transfers yet";

function Profit({ row }: Readonly<{ row: PersonRow }>) {
  if (row.received) return <span className={styles.quiet} title="Sent to this wallet, not bought">Received</span>;
  const profit = profitText(row);
  if (!profit) return <span className={styles.none} title={row.partial ? PARTIAL : undefined}>{dash}</span>;
  return <span data-tone={profit.tone}>
    <b>{profit.text}</b>{profit.share && <> <span className={styles.over}>{profit.share}</span></>}
  </span>;
}

/** `$12.6K at $2.61M`: the dollars, and the market cap they were traded at on average. */
function Side({ usd, cap }: Readonly<{ usd: string | null; cap: string | null }>) {
  const amount = dollars(usd);
  if (!amount) return dash;
  return <>{amount}{cap && amount !== "$0" && <span className={styles.at}> at {dollars(cap)}</span>}</>;
}

/** The list on its way, with every figure in its final column. */
export function PeopleSkeleton({ kind, facts = ALL_FACTS, count = 8 }: Readonly<{ kind: PeopleKind; facts?: PeopleFacts; count?: number }>) {
  const columns = COLUMNS[kind].filter(({ fact }) => !fact || facts[fact]);
  return <div className={styles.people} data-kind={kind} data-profit={facts.profit || undefined} data-buy={facts.buy || undefined} data-held={facts.held || undefined} data-lately={facts.lately || undefined}>
    <Head kind={kind} columns={columns} />
    <SkeletonRows label={kind === "holders" ? "Loading holders" : "Loading top traders"} count={count} className={clsx(styles.list, styles.loading)} rowClassName={styles.row}>
      <span className={styles.rank}><SkeletonText>1</SkeletonText></span>
      <span className={styles.who}><PersonSkeleton /></span>
      {columns.map(({ key, start }) => <span key={key} className={clsx(styles[key], !start && styles.end)}><SkeletonText>{key === "share" || key === "held" ? "0.00%" : "$00.0K"}</SkeletonText></span>)}
      <span className={styles.line}><SkeletonText>0.00% · Bought more</SkeletonText></span>
    </SkeletonRows>
  </div>;
}
