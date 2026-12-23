"use client";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useId, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FieldBox, FieldBoxIcon, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { PasteChip } from "#web/components/blast-ui/kit/PasteChip.tsx";
import type { CreateQuote } from "@blast/core/web/contracts/create.ts";

import { SearchIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { CheckIcon } from "./create-icons";
import { cx, createSlots } from "./cx";
import { QuoteMark } from "./QuoteMark";
import { quoteDisplaySymbol, quoteGroups, quoteListSearchable, quoteNoMatch, quoteRowStep, quoteSubtitle } from "./quote-coins";

/**
 * R3-90: the coins a launch can raise in, as one list both Create and Launch
 * draw (the gate's grouped list, `QuotePicker.tsx` and `LaunchForm.tsx`'s
 * "Raise in"). Every row is the coin's mark, its ticker and name, and what
 * amounts will read in; the chosen one carries a pink check and nothing else,
 * and a coin the venues cannot support says why in place of that line.
 *
 * It grows with the launchpad instead of being rebuilt for it: the coins are
 * whatever the server admits, and past six (`quoteListSearchable`) the list
 * gains a search field over ticker, name and coin type and splits into the
 * curated catalog's groups. The rows are a radio group, so ↑ and ↓ move
 * between them and Enter or Space picks, at any length.
 */
export function QuoteCoinList({ busy = false, checked, focusRef, label, onPick, quotes, reasonFor }: Readonly<{
  /** True while a pick is landing: the rows answer nothing more. */
  busy?: boolean;
  /** The coin the check sits on. */
  checked: string;
  /** Set to the element the sheet should open focus on. */
  focusRef?: MutableRefObject<HTMLElement | null>;
  label: string;
  onPick: (quote: CreateQuote) => void;
  quotes: readonly CreateQuote[];
  /** Why this coin cannot be picked now, or null. */
  reasonFor?: (quoteType: string) => string | null;
}>) {
  const [query, setQuery] = useState("");
  const searchable = quoteListSearchable(quotes.length);
  const groups = quoteGroups(quotes, searchable ? query : "");
  const listed = groups.flatMap((group) => group.quotes);
  const searchId = useId();
  const search = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  // The rows as they stand, read from the list itself: a search can drop one
  // between renders, and a stale array would move focus to a row that is gone.
  const rowsNow = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rows = rowsNow();
    const step = quoteRowStep(event.key, rows.indexOf(document.activeElement as HTMLElement), rows.length);
    if (step === null) return;
    event.preventDefault();
    rows[step]?.focus();
  };
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Down leaves the field for the list, as it does in the swap picker.
    if (event.key === "ArrowDown") {
      const first = rowsNow()[0];
      if (!first) return;
      event.preventDefault();
      first.focus();
      return;
    }
    // One coin left and Enter pressed: that is the pick, without a reach for
    // the mouse. Two or more, and Enter would be a guess, so it does nothing.
    if (event.key !== "Enter" || listed.length !== 1) return;
    const only = listed[0]!;
    if (busy || (reasonFor?.(only.quote_type) ?? null) !== null) return;
    event.preventDefault();
    onPick(only);
  };
  return (
    <>
      {searchable ? (
        <FieldBox element="div" size="md" surface="toolbar">
          <FieldBoxIcon htmlFor={searchId}><SearchIcon /></FieldBoxIcon>
          <FieldBoxInput
            aria-label="Search coins"
            autoComplete="off"
            id={searchId}
            maxLength={200}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search coins"
            ref={(field) => {
              search.current = field;
              // The keyboard is where a keyboard is likely; a phone keeps its own down until asked.
              if (field && focusRef && window.matchMedia("(hover: hover)").matches) focusRef.current = field;
            }}
            spellCheck={false}
            value={query}
          />
          <PasteChip size="xs" target={search} value={query} />
        </FieldBox>
      ) : null}
      {listed.length === 0 ? <div className={cx("qp-list")} data-search={searchable ? "" : undefined}>
        <EmptyState compact icon={<SearchIcon />} role="status" title={quoteNoMatch(query)}
          action={query.trim() && <KitButton onClick={() => { setQuery(""); search.current?.focus(); }}>Clear search</KitButton>} />
      </div> : <div aria-label={label} className={cx("qp-list")} data-search={searchable ? "" : undefined} onKeyDown={onKeyDown} ref={list} role="radiogroup">
        {groups.map((group) => (
          <section className={cx("qp-sect")} key={group.label}>
            {group.label ? <h3 className={cx("qp-glabel")}>{group.label}</h3> : null}
            <div className={cx("qp-group")}>
              {group.quotes.map((quote) => {
                const unavailable = reasonFor?.(quote.quote_type) ?? null;
                const symbol = quoteDisplaySymbol(quote.symbol);
                // Why it cannot be picked, else what the row has to add.
                const second = unavailable ?? quoteSubtitle(quote, searchable);
                return (
                  <BoardAction
                    aria-checked={quote.quote_type === checked}
                    aria-disabled={busy || unavailable !== null}
                    // A coin it cannot pick stays focusable: the row carries the
                    // reason, and a `disabled` button cannot be reached to read it.
                    focusableDisabled
                    className={cx(createSlots.quoteRow)}
                    data-q={quote.symbol}
                    key={quote.quote_type}
                    onClick={() => {
                      if (!busy && unavailable === null) onPick(quote);
                    }}
                    ref={(row) => {
                      // Open focus: the checked row, unless the search field
                      // took it. On a phone in search mode nothing claimed it
                      // before, so the sheet opened focused on nothing.
                      if (row && focusRef && quote.quote_type === checked && focusRef.current === null) focusRef.current = row;
                    }}
                    role="radio"
                    surface="plain"
                  >
                    <QuoteMark size={34} symbol={symbol} />
                    <span className={cx("t")}>
                      <b>{symbol}</b>
                      {second === null ? null : <span>{second}</span>}
                    </span>
                    <span aria-hidden="true" className={cx("qp-check")}>
                      <CheckIcon />
                    </span>
                  </BoardAction>
                );
              })}
            </div>
          </section>
        ))}
      </div>}
    </>
  );
}
