"use client";

import { useState, type ClipboardEvent, type KeyboardEvent } from "react";

import { largestFirst, listedRows, type RowsView } from "#web/lib/airdrop/airdrop-model.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { AlertCircleIcon, CloseIcon, NextIcon, PlusIcon, PreviousIcon, SearchIcon } from "../../Icons.tsx";
import { FieldGroup, TextField } from "../../kit/FormFields.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import styles from "./Airdrop.module.css";

export type WalletRow = Readonly<{ id: number; address: string; amount: string }>;
export type WalletRowNote = Readonly<{ kind: "issue" | "repeat"; text: string; field?: "address" | "amount" }>;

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
 * rows to fix; `fixRequest` (a count that goes up) opens that view from outside, on the first
 * row to fix. The last removal or clear can be undone.
 */
export function WalletRows({ rows, amounts, unit, notes, disabled = false, undo = null, fixRequest = 0, ...handlers }: RowHandlers & Readonly<{
  rows: readonly WalletRow[];
  /** Each row has its own amount. */
  amounts: boolean;
  /** The amount's unit, the coin's symbol, shown once in the column head. */
  unit: string;
  notes: ReadonlyMap<number, WalletRowNote>;
  disabled?: boolean;
  /** What the last removal or clear did, while it can be undone. */
  undo?: string | null;
  fixRequest?: number;
}>) {
  const [page, setPage] = useState(0);
  const [chosenView, setChosenView] = useState<RowsView>("added");
  const [order, setOrder] = useState<readonly number[] | null>(null);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<number | null>(null);
  const [seenFix, setSeenFix] = useState(fixRequest);
  const issues = new Set([...notes].flatMap(([id, note]) => (note.kind === "issue" ? [id] : [])));
  if (fixRequest !== seenFix) {
    setSeenFix(fixRequest);
    setChosenView("fix");
    setQuery("");
    setPage(0);
    setFocus(rows.find((row) => issues.has(row.id))?.id ?? null);
  }
  // A view that no longer applies falls back by itself: the last row fixed, or amounts turned off.
  const view: RowsView = (chosenView === "fix" && issues.size === 0) || (chosenView === "largest" && !amounts) ? "added" : chosenView;
  const listed = listedRows(rows, issues, view, query, order);
  const pages = Math.max(1, Math.ceil(listed.length / PAGE));
  const shownPage = Math.min(page, pages - 1);
  const shown = listed.slice(shownPage * PAGE, shownPage * PAGE + PAGE);
  const position = new Map(rows.map((row, at) => [row.id, at + 1]));
  const filled = rows.filter((row) => row.address || row.amount).length;
  const appendable = view === "added" && !query;

  function choose(next: RowsView) {
    setChosenView(next);
    setOrder(next === "largest" ? largestFirst(rows) : null);
    setPage(0);
  }
  function add() {
    setFocus(handlers.onAdd());
    setPage(Math.floor(rows.length / PAGE));
  }

  return (
    <div className={styles.rows} data-amounts={amounts || undefined}>
      <RowTools search={filled >= SEARCH_FROM} query={query} onQuery={(next) => { setQuery(next); setPage(0); }} amounts={amounts} fixCount={issues.size} view={view} onView={choose} />
      <div className={styles.rowHead} aria-hidden="true">
        <span className={styles.rowIndex}>#</span>
        <span>Wallet address</span>
        {amounts ? <span className={styles.rowHeadAmount}>Amount{unit ? ` · ${unit}` : ""}</span> : null}
      </div>
      <ol className={styles.rowList} aria-label="Wallets">
        {shown.map((row, index) => (
          <Row
            key={row.id}
            row={row}
            number={position.get(row.id) ?? 0}
            note={notes.get(row.id)}
            amounts={amounts}
            unit={unit}
            disabled={disabled}
            autoFocus={focus === row.id}
            placeholder={rows.length === 1 ? "Paste one wallet or a whole list" : "0x…"}
            onChange={handlers.onChange}
            onRemove={handlers.onRemove}
            onEnter={() => { if (index === shown.length - 1 && appendable && shownPage === pages - 1) add(); }}
            onPaste={(event) => { if (handlers.onPaste(row.id, event.clipboardData.getData("text"))) event.preventDefault(); }}
          />
        ))}
      </ol>
      {query && listed.length === 0 ? <p className={styles.rowsMore}>No wallet matches “{query}”.</p> : null}
      {pages > 1 ? <Pager page={shownPage} pages={pages} total={listed.length} onPage={setPage} /> : null}
      <div className={styles.rowActions}>
        <KitButton disabled={disabled || !appendable} icon={<PlusIcon />} onClick={add} size="sm" type="button" variant="line">Add wallet</KitButton>
        {filled ? <KitButton disabled={disabled} onClick={handlers.onClear} size="sm" type="button" variant="text">Clear all</KitButton> : null}
        {undo && handlers.onUndo ? (
          <span className={styles.undo} role="status">
            {undo}
            <KitButton disabled={disabled} onClick={handlers.onUndo} size="sm" type="button" variant="text">Undo</KitButton>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function RowTools({ search, query, onQuery, amounts, fixCount, view, onView }: Readonly<{
  search: boolean;
  query: string;
  onQuery: (query: string) => void;
  amounts: boolean;
  fixCount: number;
  view: RowsView;
  onView: (view: RowsView) => void;
}>) {
  const views = [
    { value: "added", label: "As added" },
    ...(amounts ? [{ value: "largest", label: "Largest first" }] : []),
    ...(fixCount ? [{ value: "fix", label: `To fix · ${fixCount.toLocaleString("en-US")}` }] : []),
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
      {views.length > 1 ? <Seg aria-label="Order" items={views} value={view} onValueChange={(next: string) => onView(next as RowsView)} /> : null}
    </div>
  );
}

/** Previous and next page, with which rows this page holds. */
function Pager({ page, pages, total, onPage }: Readonly<{ page: number; pages: number; total: number; onPage: (page: number) => void }>) {
  const first = page * PAGE + 1;
  const last = Math.min(total, first + PAGE - 1);
  return (
    <nav className={styles.pager} aria-label="Wallet pages">
      <IconButton aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)} size="sm" tone="matte">
        <PreviousIcon />
      </IconButton>
      <span className="num" aria-live="polite">
        {first.toLocaleString("en-US")}–{last.toLocaleString("en-US")} <span>of {total.toLocaleString("en-US")} {total === 1 ? "row" : "rows"}</span>
      </span>
      <IconButton aria-label="Next page" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} size="sm" tone="matte">
        <NextIcon />
      </IconButton>
    </nav>
  );
}

function Row({ row, number, note, amounts, unit, disabled, autoFocus, placeholder, onChange, onRemove, onEnter, onPaste }: Readonly<{
  row: WalletRow;
  /** The row's place in the whole list, as added. */
  number: number;
  note: WalletRowNote | undefined;
  amounts: boolean;
  unit: string;
  disabled: boolean;
  autoFocus: boolean;
  placeholder: string;
  onChange: RowHandlers["onChange"];
  onRemove: RowHandlers["onRemove"];
  onEnter: () => void;
  onPaste: (event: ClipboardEvent<HTMLInputElement>) => void;
}>) {
  // A phone field shows about 13 characters, so a resting address reads as its start and end, like a byline.
  const phone = usePhoneLayout();
  const [editing, setEditing] = useState<"clean" | "typed" | null>(null);
  // A row being typed into keeps its note to itself until the trader moves on, so rows below never jump.
  const shownNote = editing === "typed" && note?.kind === "issue" ? undefined : note;
  const noteId = shownNote ? `airdrop-row-${row.id}-note` : undefined;
  const invalid = shownNote?.kind === "issue" ? shownNote.field ?? "address" : null;
  const resting = phone && !editing && row.address.length > 16 ? `${row.address.slice(0, 6)}…${row.address.slice(-6)}` : row.address;
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onEnter();
  }
  const decimal = decimalFieldProps((amount) => {
    setEditing("typed");
    onChange(row.id, { amount });
  });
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
        disabled={disabled}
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
        <TextField
          aria-describedby={noteId}
          aria-invalid={invalid === "amount" || undefined}
          aria-label={`Amount ${number}${unit ? ` in ${unit}` : ""}`}
          autoComplete="off"
          className={styles.rowAmount}
          disabled={disabled}
          inputMode="decimal"
          onKeyDown={keyDown}
          placeholder="0"
          value={row.amount}
          {...decimal}
          // A list pasted here fills rows like one pasted into an address; a lone amount is the field's.
          onPaste={(event) => {
            onPaste(event);
            if (!event.defaultPrevented) decimal.onPaste(event);
          }}
        />
      ) : null}
      <IconButton aria-label={`Remove wallet ${number}`} disabled={disabled} hit onClick={() => onRemove(row.id)} size="sm" tone="muted">
        <CloseIcon />
      </IconButton>
      {shownNote ? (
        <p className={styles.rowNote} data-kind={shownNote.kind} id={noteId}>
          {shownNote.kind === "issue" ? <AlertCircleIcon /> : null}
          {shownNote.text}
        </p>
      ) : null}
    </li>
  );
}
