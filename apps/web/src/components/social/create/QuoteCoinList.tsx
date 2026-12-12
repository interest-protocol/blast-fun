"use client";

import { useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";

import { FieldGroup, TextField } from "#web/components/blast-ui/TextField.tsx";
import type { CreateQuote } from "@blast/core/web/contracts/create.ts";

import { SearchIcon } from "../coins/icons";
import { CheckIcon } from "./create-icons";
import { cx } from "./cx";
import { QuoteMark } from "./QuoteMark";
import { quoteDisplaySymbol, quoteGroups, quoteListSearchable, quoteNoMatch, quoteRowStep } from "./quote-coins";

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
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const listed = groups.flatMap((group) => group.quotes);
  rows.current.length = listed.length;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = quoteRowStep(event.key, rows.current.indexOf(document.activeElement as HTMLButtonElement | null), listed.length);
    if (step === null) return;
    event.preventDefault();
    rows.current[step]?.focus();
  };
  return (
    <>
      {searchable ? (
        <FieldGroup className={cx("qp-search")}>
          <span aria-hidden="true"><SearchIcon /></span>
          <TextField
            aria-label="Search coins"
            autoComplete="off"
            maxLength={200}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search name, ticker or coin type"
            ref={(field) => {
              // The keyboard is where a keyboard is likely; a phone keeps its own down until asked.
              if (field && focusRef && window.matchMedia("(hover: hover)").matches) focusRef.current = field;
            }}
            spellCheck={false}
            value={query}
          />
        </FieldGroup>
      ) : null}
      <div aria-label={label} className={cx("qp-list")} data-search={searchable ? "" : undefined} onKeyDown={onKeyDown} role="radiogroup">
        {groups.map((group) => (
          <section className={cx("qp-sect")} key={group.label}>
            {group.label ? <h3 className={cx("qp-glabel")}>{group.label}</h3> : null}
            <div className={cx("qp-group")}>
              {group.quotes.map((quote) => {
                const index = listed.indexOf(quote);
                const unavailable = reasonFor?.(quote.quote_type) ?? null;
                const symbol = quoteDisplaySymbol(quote.symbol);
                return (
                  <button
                    aria-checked={quote.quote_type === checked}
                    aria-disabled={busy || unavailable !== null}
                    className={cx("qp-row")}
                    data-q={quote.symbol}
                    key={quote.quote_type}
                    onClick={() => {
                      if (!busy && unavailable === null) onPick(quote);
                    }}
                    ref={(row) => {
                      rows.current[index] = row;
                      if (row && focusRef && !searchable && quote.quote_type === checked) focusRef.current = row;
                    }}
                    role="radio"
                    type="button"
                  >
                    <QuoteMark size={34} symbol={symbol} />
                    <span className={cx("t")}>
                      <b>{symbol}</b>
                      <span>{unavailable ?? quote.note}</span>
                    </span>
                    <span aria-hidden="true" className={cx("qp-check")}>
                      <CheckIcon />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      {listed.length === 0 ? <p className={cx("qp-empty")} role="status">{quoteNoMatch(query)}</p> : null}
    </>
  );
}
