"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";

import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { FieldGroup, TextField } from "#web/components/blast-ui/TextField.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { prefersReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { CreateQuote } from "@blast/core/web/contracts/create.ts";
import { draftQuote, switchDraftQuote } from "@blast/core/modules/social/create/model.ts";

import { SearchIcon } from "../coins/icons";
import { CheckIcon } from "./create-icons";
import { createStore, type CreateState } from "./create-store";
import { cx } from "./cx";
import { QuoteMark } from "./QuoteMark";
import { quoteDisplaySymbol, availablePickerQuotes, QUOTE_PICKER_COPY, quoteGroups, quoteListSearchable, quoteNoMatch, quotePickCloseMs, quoteRowStep, quoteSwitchMessage, quoteUnavailableReason } from "./quote-coins";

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
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The rows as they stand, read from the group itself: a search can drop
    // one between renders, and a stale list would move focus to a gone row.
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const step = quoteRowStep(event.key, rows.indexOf(document.activeElement as HTMLElement), rows.length);
    if (step === null) return;
    event.preventDefault();
    rows[step]?.focus();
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

/**
 * R3-42 / R3-86: Create's "Raise in" picker, oa41's `openQuotePicker`: a
 * sheet with the coins a sale can collect as one inset grouped list (each
 * row the coin and what its target and prices read in), the chosen one marked
 * by a pink check and nothing else, and the footer "Buyers can pay with either
 * coin. …". The coins are the server's answer (`CreateDraftResponse.quotes`:
 * admitted by the deployed policy and price/test gates), plus the draft's
 * own coin when available. Coins supported by either DEX are offered,
 * and each new coin defaults to Cetus when supported, otherwise Bluefin.
 *
 * Picking the other coin moves the check at once; a beat later (240 ms, none
 * under reduced motion) the sheet closes and the target, the limits and the
 * minimums are converted for SUI/USDC or kept unchanged for other coins (`switchDraftQuote`,
 * the gate's `niceRound`), then it says so: "Raising in SUI" / "Amounts
 * converted at today’s SUI price". Only this explicit pick converts; a
 * reload, a save or a publish never does. Without a price nothing is
 * converted at a guessed rate: SUI is not offered, and a pick it cannot
 * convert changes nothing. The current row takes focus on open, and
 * ↑ / ↓ move between the rows.
 */

export function QuotePicker({ state }: Readonly<{ state: CreateState }>) {
  const toast = useToast();
  const titleId = "cr-quote-title";
  const close = () => createStore.set({ quoteOpen: false });
  const current = draftQuote(state.draft);
  // The coin a pick has just checked, until the sheet closes a beat later.
  const [landing, setLanding] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focus = useRef<HTMLElement | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const checked = landing ?? current.quote_type;
  const pick = (quote: CreateQuote) => {
    if (landing !== null || quoteUnavailableReason(state, quote.quote_type)) return;
    if (quote.quote_type === current.quote_type) {
      close();
      return;
    }
    const next = switchDraftQuote(state.draft, quote.quote_type, state.suiPrice);
    if (next === null) {
      // No price to convert at: nothing changes, and nothing is guessed.
      close();
      toast(`Raising in ${quoteDisplaySymbol(current.symbol)}`, { sub: "Blast can’t convert the amounts without today’s SUI price." });
      return;
    }
    setLanding(quote.quote_type);
    timer.current = setTimeout(() => {
      timer.current = null;
      setLanding(null);
      const latest = createStore.get();
      if (quoteUnavailableReason(latest, quote.quote_type)) return;
      const updated = switchDraftQuote(latest.draft, quote.quote_type, latest.suiPrice);
      if (updated === null) return;
      createStore.edit(() => updated);
      close();
      toast(`Raising in ${quoteDisplaySymbol(quote.symbol)}`, { sub: quoteSwitchMessage(current, quote) });
    }, quotePickCloseMs(prefersReducedMotion()));
  };
  const quotes = availablePickerQuotes(state);
  if (quotes.length === 0 || quotes.length === 1 && quotes[0]?.quote_type === current.quote_type) return null;
  return (
    <Sheet
      className={cx("cr-qsheet")}
      initialFocus={() => focus.current}
      labelledBy={titleId}
      onRequestClose={close}
      open={state.quoteOpen}
    >
      <SheetClose onClick={close} />
      <SheetHeading id={titleId} title={QUOTE_PICKER_COPY.title} />
      <QuoteCoinList
        busy={landing !== null}
        checked={checked}
        focusRef={focus}
        label={QUOTE_PICKER_COPY.title}
        onPick={pick}
        quotes={quotes}
        reasonFor={(quoteType) => quoteUnavailableReason(state, quoteType)}
      />
      {quotes.some((quote) => quote.symbol === "TEST_SUI") ? <p className={cx("qp-foot")}>TSUI is a test coin on Bluefin. Buyers need TSUI; it has no real value.</p> : null}
    </Sheet>
  );
}
