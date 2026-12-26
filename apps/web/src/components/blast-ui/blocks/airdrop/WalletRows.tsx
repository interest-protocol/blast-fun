"use client";

import { useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";

import { largestFirst, listedRows, type RowsView } from "#web/lib/airdrop/airdrop-model.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { AlertCircleIcon, CloseIcon, NextIcon, PlusIcon, PreviousIcon, SearchIcon } from "../../Icons.tsx";
import { SmoothHeight } from "../../kit/form-motion.tsx";
import { FieldGroup, TextField } from "../../kit/FormFields.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import styles from "./Airdrop.module.css";

export type WalletRow = Readonly<{ id: number; address: string; amount: string }>;
export type WalletRowNote = Readonly<{ kind: "issue" | "caution" | "repeat"; text: string; field?: "address" | "amount" }>;
/** One press outside the list that opens some of its rows: those to fix, or the ones by these ids, to check. */
export type RowsRequest = Readonly<{ view: "fix" } | { view: "check"; ids: ReadonlySet<number> }>;

/** A page of rows: an airdrop can hold thousands, and 50 is a list a trader can check by eye. */
const PAGE = 50;
/** From this many rows a search field helps find one wallet. */
const SEARCH_FROM = 8;

type RowHandlers = Readonly<{
  onChange: (id: number, patch: Partial<Pick<WalletRow, "address" | "amount">>) => void;
  onRemove: (id: number) => void;
  /** Adds an empty row at the end and returns its id. */
  onAdd: () => number;
  /** A list pasted into row `id`; true when it became rows. */
  onPaste: (id: number, text: string) => boolean;
  onClear: () => void;
  onUndo?: () => void;
}>;

/**
 * The airdrop's wallets as rows of address and (with amounts per wallet) amount, 50 to a page.
 * A list pasted into any field fills rows from that row on. A row's problem shows under it once
 * the trader stops typing in it. The list can be searched, put largest first or narrowed to the
 * rows to fix; a new `request` opens those, or the rows to check, from outside. The last removal
 * or clear can be undone.
 */
export function WalletRows({ rows, amounts, each = null, unit, notes, disabled = false, undo = null, request = null, ...handlers }: RowHandlers & Readonly<{
  rows: readonly WalletRow[];
  /** Each row has its own amount. */
  amounts: boolean;
  /** The amount every wallet gets when they all get the same: shown in each row's amount column, so both modes line up. */
  each?: string | null;
  /** The amount's unit, the coin's symbol, shown once in the column head. */
  unit: string;
  notes: ReadonlyMap<number, WalletRowNote>;
  /** Sending or stopped part-way: rows are read-only but can still be searched, paged and copied from. */
  disabled?: boolean;
  /** What the last removal or clear did, while it can be undone. */
  undo?: string | null;
  request?: RowsRequest | null;
}>) {
  const filled = rows.filter((row) => row.address || row.amount).length;
  const searchable = filled >= SEARCH_FROM;
  const { view, query, toFix, toCheck, listed, shown, shownPage, pages, focus, setPage, setQuery, choose, setFocus } = useRowsView(rows, notes, amounts, request, searchable);
  const position = new Map(rows.map((row, at) => [row.id, at + 1]));
  const column = amountColumn(amounts, each);
  const appendable = view === "added" && !query;
  function add() {
    setFocus(handlers.onAdd());
    setPage(Math.floor(rows.length / PAGE));
  }
  const lastPage = shownPage === pages - 1;
  const actions = (announced: boolean) => (
    <div className={styles.rowActions}>
      <KitButton disabled={disabled || !appendable} icon={<PlusIcon />} onClick={add} size="sm" type="button" variant="line">Add wallet</KitButton>
      {filled ? <KitButton disabled={disabled} onClick={handlers.onClear} size="sm" type="button" variant="text">Clear all</KitButton> : null}
      {undo && handlers.onUndo ? (
        <span className={styles.undo} role={announced ? "status" : undefined}>
          {undo}
          <KitButton disabled={disabled} onClick={handlers.onUndo} size="sm" type="button" variant="text">Undo</KitButton>
        </span>
      ) : null}
    </div>
  );

  return (
    <div className={styles.rows} data-amounts={column}>
      <div>
        <SmoothHeight>
          <RowTools search={searchable} query={query} onQuery={setQuery} amounts={amounts} fixCount={toFix.size} checkCount={toCheck.size} view={view} onView={choose} actions={searchable ? actions(false) : null} />
          {/* The field's placeholder already says it takes a wallet, so only the amount column, which carries the unit, gets a heading. */}
          {column ? (
            <div className={styles.rowHead} aria-hidden="true">
              <span className={styles.rowHeadAmount}>Amount{unit ? ` · ${unit}` : ""}</span>
            </div>
          ) : null}
        </SmoothHeight>
        <ol className={styles.rowList} aria-label="Wallets">
          {shown.map((row, index) => (
            <Row
              key={row.id}
              row={row}
              number={position.get(row.id) ?? 0}
              note={notes.get(row.id)}
              amounts={amounts}
              each={each}
              unit={unit}
              disabled={disabled}
              autoFocus={focus === row.id}
              placeholder={rows.length === 1 ? "Paste wallet or list" : "0x…"}
              onChange={handlers.onChange}
              onRemove={handlers.onRemove}
              // Locked rows stay copyable but read-only: a paste or Enter there changes nothing.
              onEnter={() => { if (!disabled && index === shown.length - 1 && appendable && lastPage) add(); }}
              onPaste={(event) => { if (!disabled && handlers.onPaste(row.id, event.clipboardData.getData("text"))) event.preventDefault(); }}
            />
          ))}
        </ol>
      </div>
      {query && listed.length === 0 ? <p className={styles.rowsMore}>No wallet matches “{query}”.</p> : null}
      {pages > 1 ? <Pager page={shownPage} pages={pages} total={listed.length} onPage={setPage} /> : null}
      {actions(true)}
    </div>
  );
}

/** What the amount column holds: an amount per wallet, or the one amount they share. */
function amountColumn(typed: boolean, each: string | null): "typed" | "same" | undefined {
  if (typed) return "typed";
  return each === null ? undefined : "same";
}

/**
 * Which rows show: the view, the search, the page, and the row to focus. A view that no longer
 * applies falls back by itself (the last row fixed, or amounts turned off). A new `request` opens
 * its rows, those to fix with the first of them ready to type in.
 */
function useRowsView(rows: readonly WalletRow[], notes: ReadonlyMap<number, WalletRowNote>, amounts: boolean, request: RowsRequest | null, searchable: boolean) {
  const [page, setPage] = useState(0);
  const [chosenView, setChosenView] = useState<RowsView>("added");
  const [order, setOrder] = useState<readonly number[] | null>(null);
  const [query, setQuery] = useState("");
  // A search whose field is gone would hide wallets that Send still pays.
  if (query && !searchable) setQuery("");
  const [focus, setFocus] = useState<number | null>(null);
  const [seen, setSeen] = useState(request);
  const toFix = new Set([...notes].flatMap(([id, note]) => (note.kind === "issue" ? [id] : [])));
  const toCheck = new Set([...notes.keys()].filter((id) => request?.view === "check" && request.ids.has(id)));
  if (request && request !== seen) {
    setSeen(request);
    setChosenView(request.view);
    setQuery("");
    setPage(0);
    setFocus(request.view === "fix" ? rows.find((row) => toFix.has(row.id))?.id ?? null : null);
  }
  const view = viewThatApplies(chosenView, { fix: toFix.size > 0, check: toCheck.size > 0, largest: amounts, added: true });
  const listed = listedRows(rows, view === "check" ? toCheck : toFix, view, query, order);
  const pages = Math.max(1, Math.ceil(listed.length / PAGE));
  const shownPage = Math.min(page, pages - 1);
  return {
    view,
    query,
    toFix,
    toCheck,
    listed,
    shown: listed.slice(shownPage * PAGE, shownPage * PAGE + PAGE),
    shownPage,
    pages,
    focus,
    setFocus,
    setPage,
    setQuery(next: string) {
      setQuery(next);
      setPage(0);
    },
    choose(next: RowsView) {
      setChosenView(next);
      setOrder(next === "largest" ? largestFirst(rows) : null);
      setPage(0);
    },
  };
}

const viewThatApplies = (chosen: RowsView, applies: Readonly<Record<RowsView, boolean>>): RowsView => (applies[chosen] ? chosen : "added");

function RowTools({ search, query, onQuery, amounts, fixCount, checkCount, view, onView, actions }: Readonly<{
  search: boolean;
  query: string;
  onQuery: (query: string) => void;
  amounts: boolean;
  fixCount: number;
  checkCount: number;
  view: RowsView;
  onView: (view: RowsView) => void;
  /** Add wallet, Clear all and Undo again, so a long list needs no scroll to its end. */
  actions: ReactNode;
}>) {
  const views = [
    { value: "added", label: "As added" },
    ...(amounts ? [{ value: "largest", label: "Largest first" }] : []),
    ...(fixCount ? [{ value: "fix", label: `To fix · ${fixCount.toLocaleString("en-US")}` }] : []),
    ...(checkCount ? [{ value: "check", label: `To check · ${checkCount.toLocaleString("en-US")}` }] : []),
  ];
  if (!search && views.length < 2) return null;
  return (
    <div className={styles.rowTools}>
      {search ? (
        <FieldGroup className={styles.rowSearch}>
          <SearchIcon aria-hidden="true" />
          <TextField aria-label="Find a wallet" autoCapitalize="off" autoComplete="off" onChange={(event) => onQuery(event.currentTarget.value)} placeholder="Find a wallet" spellCheck={false} type="search" value={query} />
        </FieldGroup>
      ) : null}
      {actions}
      {views.length > 1 ? <Seg aria-label="Order" className={styles.rowViews} items={views} size="sm" value={view} onValueChange={(next: string) => onView(next as RowsView)} /> : null}
    </div>
  );
}

/** Previous and next page, with which rows this page holds. */
function Pager({ page, pages, total, onPage }: Readonly<{ page: number; pages: number; total: number; onPage: (page: number) => void }>) {
  const first = page * PAGE + 1;
  const last = Math.min(total, first + PAGE - 1);
  return (
    <nav className={styles.pager} aria-label="Wallet pages">
      <IconButton aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)} size="sm" steps tone="matte">
        <PreviousIcon />
      </IconButton>
      <span className="num" aria-live="polite">
        {first.toLocaleString("en-US")}–{last.toLocaleString("en-US")} <span>of {total.toLocaleString("en-US")} {total === 1 ? "row" : "rows"}</span>
      </span>
      <IconButton aria-label="Next page" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} size="sm" steps tone="matte">
        <NextIcon />
      </IconButton>
    </nav>
  );
}

function Row({ row, number, note, amounts, each, unit, disabled, autoFocus, placeholder, onChange, onRemove, onEnter, onPaste }: Readonly<{
  row: WalletRow;
  /** The row's place in the whole list, as added. */
  number: number;
  note: WalletRowNote | undefined;
  amounts: boolean;
  each: string | null;
  unit: string;
  disabled: boolean;
  autoFocus: boolean;
  placeholder: string;
  onChange: RowHandlers["onChange"];
  onRemove: RowHandlers["onRemove"];
  onEnter: () => void;
  onPaste: (event: ClipboardEvent<HTMLInputElement>) => void;
}>) {
  const phone = usePhoneLayout();
  const [editing, setEditing] = useState<"clean" | "typed" | null>(null);
  const { shownNote, noteId, invalid } = noteState(row.id, note, editing === "typed");
  const resting = phone && !editing ? shortAddress(row.address) : row.address;
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onEnter();
  }
  return (
    <li className={styles.row} data-issue={invalid ?? undefined} onBlur={() => setEditing(null)} onFocus={() => setEditing((state) => state ?? "clean")}>
      <span className={styles.rowIndex} aria-hidden="true">{number}</span>
      <TextField
        aria-describedby={noteId}
        aria-invalid={invalid === "address" || undefined}
        aria-label={`Wallet address ${number}`}
        autoCapitalize="off"
        autoComplete="off"
        autoFocus={autoFocus}
        className={styles.address}
        readOnly={disabled}
        onChange={(event) => {
          setEditing("typed");
          onChange(row.id, { address: event.currentTarget.value });
        }}
        onKeyDown={keyDown}
        onPaste={onPaste}
        placeholder={placeholder}
        spellCheck={false}
        title={row.address || undefined}
        value={resting}
      />
      {amounts ? (
        <RowAmount
          describedBy={noteId}
          disabled={disabled}
          invalid={invalid === "amount"}
          label={`Amount ${number}${unit ? ` in ${unit}` : ""}`}
          onAmount={(amount) => {
            setEditing("typed");
            onChange(row.id, { amount });
          }}
          onKeyDown={keyDown}
          onPaste={onPaste}
          value={row.amount}
        />
      ) : each !== null ? (
        <span className={styles.rowEach}>{each || "0"}</span>
      ) : null}
      <IconButton aria-label={`Remove wallet ${number}`} disabled={disabled} hit onClick={() => onRemove(row.id)} size="sm" tone="muted">
        <CloseIcon />
      </IconButton>
      {/* The phone's field shows only its start and end, and a caution's address is read in full before it is paid. */}
      {shownNote ? <NoteLine note={shownNote} id={noteId} address={phone && shownNote.kind === "caution" ? row.address : null} /> : null}
    </li>
  );
}

function NoteLine({ note, id, address }: Readonly<{ note: WalletRowNote; id: string | undefined; address: string | null }>) {
  return (
    <p className={styles.rowNote} data-kind={note.kind} id={id}>
      {note.kind === "repeat" ? null : <AlertCircleIcon />}
      <span>
        {note.text}
        {address === null ? null : <span className={styles.rowFullAddress}>{address}</span>}
      </span>
    </p>
  );
}

/** A row being typed into keeps its problem or caution to itself until the trader moves on, so rows below never jump. */
function noteState(id: number, note: WalletRowNote | undefined, typing: boolean) {
  const shownNote = typing && note?.kind !== "repeat" ? undefined : note;
  const invalid = shownNote?.kind === "issue" ? shownNote.field ?? "address" : null;
  return { shownNote, noteId: shownNote ? `airdrop-row-${id}-note` : undefined, invalid };
}

/** A phone field shows about 13 characters, so a resting address reads as its start and end, like a byline. */
function shortAddress(address: string): string {
  return address.length > 16 ? `${address.slice(0, 6)}…${address.slice(-6)}` : address;
}

function RowAmount({ value, label, describedBy, invalid, disabled, onAmount, onKeyDown, onPaste }: Readonly<{
  value: string;
  label: string;
  describedBy: string | undefined;
  invalid: boolean;
  disabled: boolean;
  onAmount: (amount: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLInputElement>) => void;
}>) {
  const decimal = decimalFieldProps(onAmount, { locked: disabled });
  return (
    <TextField
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      aria-label={label}
      autoComplete="off"
      className={styles.rowAmount}
      readOnly={disabled}
      inputMode="decimal"
      onKeyDown={onKeyDown}
      placeholder="0"
      value={value}
      {...decimal}
      // A list pasted here fills rows like one pasted into an address; a lone amount is the field's.
      onPaste={(event) => {
        onPaste(event);
        if (!event.defaultPrevented) decimal.onPaste(event);
      }}
    />
  );
}
