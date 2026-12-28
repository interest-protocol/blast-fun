"use client";

import { takeEarlyChoice, takeEarlyKey } from "../../../early-choice.ts";
import { shortcutBlocked } from "../../../nav.ts";
import { keyShortcuts } from "./hotkeys.ts";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { SOCIAL_TRADE_COINS_MAX_QUERY } from "@blast/core/web/contracts/trades.ts";

import { Seg } from "../../../kit/Seg.tsx";
import { FieldBox, FieldBoxIcon, FieldBoxInput } from "../../../kit/Field.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { SearchIcon, SlidersIcon, SortIcon } from "../../../Icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitWindow, KitWindowPopup, KitWindowTrigger } from "../../../kit/KitWindow.tsx";
import { usePhoneLayout } from "../../../use-shell-prefs.ts";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { PasteChip } from "../../../kit/PasteChip.tsx";
import { focusForTyping } from "../focus-for-typing.ts";
import { capNumber } from "../dollar-text.ts";
import { MoneyRangeField } from "../MoneyRangeField.tsx";
import type { MoneyRange } from "../money-range.ts";
import type { DesktopSortOption } from "./home-filter-options.ts";
import controls from "../../../kit/Toolbar.module.css";
import styles from "./DesktopSearch.module.css";
import { useLandFocus } from "./land-focus.ts";

export type DesktopSearchProps = Readonly<{
  opener?: HTMLElement | null;
  query: string;
  onQueryChange: (query: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  hotkey?: string;
  /** The results listbox's id and its highlighted option's id, for the combobox. */
  listId?: string;
  activeId?: string;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  children?: ReactNode;
}>;

/** Home's Search launcher and centered results dialog. */
export function DesktopSearch({ opener, query, onQueryChange, open, onOpenChange, onOpenChangeComplete, hotkey, listId, activeId, onKeyDown, children }: DesktopSearchProps) {
  const phone = usePhoneLayout();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const attachTrigger = useCallback((button: HTMLButtonElement | null) => {
    trigger.current = button;
    takeEarlyChoice(button);
  }, []);
  const from = useRef<HTMLElement | null>(opener ?? null);
  const changeOpen = (next: boolean) => {
    if (next && !open) {
      from.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    }
    onOpenChange(next);
  };
  const jump = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (!hotkey || open || event.key.toUpperCase() !== hotkey.toUpperCase() || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.repeat || event.isComposing || event.defaultPrevented || shortcutBlocked(event.target)) return;
    if (!trigger.current?.getClientRects().length) return;
    event.preventDefault();
    changeOpen(true);
  });

  useEffect(() => {
    if (!hotkey) return;
    // The Home shortcut wins over the shell's search shortcut when its launcher is visible.
    const handleKey = (event: globalThis.KeyboardEvent) => jump(event);
    document.addEventListener("keydown", handleKey, true);
    return () => document.removeEventListener("keydown", handleKey, true);
  }, [hotkey]);
  // Once, as Search first starts to listen: the key a trader has just chosen for it must not open it.
  useEffect(() => {
    // After the page has read this browser's own shortcuts: the first pass still has the usual ones.
    const timer = setTimeout(() => {
      const early = takeEarlyKey();
      if (early) jump(early);
    });
    return () => clearTimeout(timer);
  }, []);

  return (
    <KitWindow open={open} onOpenChange={changeOpen} onOpenChangeComplete={(next) => {
      const field = input.current;
      if (next && field && !field.closest('[role="dialog"]')?.contains(document.activeElement)) {
        field.focus({ preventScroll: true });
      }
      onOpenChangeComplete?.(next);
    }}>
      {opener === undefined && <KitWindowTrigger
        aria-keyshortcuts={hotkey && keyShortcuts(hotkey)}
        className={clsx(kitSlots.searchTrigger, controls.control, styles.searchTrigger)}
        data-early-press=""
        data-home-search-trigger={listId}
        ref={attachTrigger}
      >
        <SearchIcon />
        <span>Search coins, people</span>
      </KitWindowTrigger>}
      <KitWindowPopup
        className={styles.searchDialog}
        finalFocus={() => {
          // A window opened as this one closes (Swap by its key) keeps the focus it has.
          const next = document.activeElement?.closest('[role="dialog"]');
          if (next && !next.contains(input.current)) return false;
          return from.current?.isConnected ? from.current : trigger.current;
        }}
        initialFocus={phone ? input : () => focusForTyping(input.current)}
        title="Search"
        wide
      >
        <div className={styles.searchField}>
          <FieldBox element="div" size="md" surface="toolbar">
            <FieldBoxIcon htmlFor={inputId}><SearchIcon /></FieldBoxIcon>
            <FieldBoxInput
              aria-activedescendant={activeId}
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded={listId ? open : undefined}
              aria-label="Search coins, people and theses"
              autoComplete="off"
              enterKeyHint="go"
              id={inputId}
              onChange={(event) => onQueryChange(event.target.value.slice(0, SOCIAL_TRADE_COINS_MAX_QUERY))}
              onKeyDown={onKeyDown}
              placeholder={phone ? "Search" : "Search coins, people and theses"}
              ref={input}
              role={listId ? "combobox" : undefined}
              spellCheck={false}
              value={query}
            />
            <PasteChip size="xs" target={input} value={query} />
          </FieldBox>
        </div>
        {children}
      </KitWindowPopup>
    </KitWindow>
  );
}

export type DesktopSortProps<V extends string> = Readonly<{
  options: readonly DesktopSortOption<V>[];
  value: V;
  onChange: (value: V) => void;
}>;

/** The ranges as typed ("10K", "1M"), by range id. Empty or missing is open. */
export type DesktopRangeValues = Readonly<Record<string, Readonly<{ min?: string; max?: string }>>>;

export type DesktopFilterPopoverProps<V extends string> = Readonly<{
  ranges: readonly MoneyRange[];
  values: DesktopRangeValues;
  onRangeChange: (id: string, end: "min" | "max", text: string) => void;
  /** Trending's sort orders, at the top. */
  sort?: DesktopSortProps<V>;
  /** Clears every filter (and the sort); the popover closes. */
  onReset: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

/**
 * Home's Filters (`hm-flt`): the raised button with the pink dot while anything is set, and its
 * popover: Trending's sort chips, a Min and Max box per range, Reset and Apply. Ranges
 * apply as typed; Apply only closes.
 */
export function DesktopFilterPopover<V extends string>({ ranges, values, onRangeChange, sort, onReset, open, onOpenChange }: DesktopFilterPopoverProps<V>) {
  const id = useId();
  const rangeOn = ranges.some(({ id: key }) => capNumber(values[key]?.min) !== null || capNumber(values[key]?.max) !== null);
  const sorted = sort && sort.value !== sort.options[0]?.value ? sort.options.find((option) => option.value === sort.value) : undefined;
  const label = filterLabel({ sorted: sorted?.label, rangeOn });
  const on = !!sorted || rangeOn;
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const actions = useRef<HTMLDivElement>(null);
  // The board lands on the chosen sort, else the first button.
  useLandFocus(shown, actions, '[role="radio"][aria-checked="true"], .k-btn');
  return (
    <div className={styles.anchor}>
      <KitPopover open={shown}
        onOpenChange={(next) => {
          setOwn(next);
          onOpenChange?.(next);
        }}>
        <KitPopoverTrigger render={
          <IconButton aria-label={label} className={kitSlots.filterButton} tone="matte" dot={on} title="Filters">
            <SlidersIcon />
          </IconButton>
        } />
        <KitPopoverPopup className={styles.filterPanel}>
          <KitPopoverTitle>Filters</KitPopoverTitle>
          {sort ? (
            <div className="flt-g">
              <span className={clsx("k-flabel", styles.soft)} id={`${id}-sort`}>Sort</span>
              <Seg aria-labelledby={`${id}-sort`} tight items={sort.options} value={sort.value} onValueChange={sort.onChange} />
            </div>
          ) : null}
          {ranges.map((range) => (
            <MoneyRangeField bounds={values[range.id]} key={range.id} range={range}
              onChange={(end, text) => onRangeChange(range.id, end, text)} />
          ))}
          <div className="k-actions" ref={actions}>
            <KitButton className={kitSlots.amountTrigger} variant="text"
              onClick={() => {
                onReset();
                setOwn(false);
                onOpenChange?.(false);
              }}>Reset</KitButton>
            <KitButton variant="primary"
              onClick={() => {
                setOwn(false);
                onOpenChange?.(false);
              }}>Apply</KitButton>
          </div>
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}

/** The Filters button's spoken name, as the board words it. */
function filterLabel({ sorted, rangeOn }: Readonly<{ sorted?: string; rangeOn: boolean }>): string {
  const parts = [sorted ? `sorted by ${sorted}` : "", rangeOn ? "range set" : ""].filter(Boolean);
  return parts.length ? `Filters: ${parts.join(", ")}` : "Filters";
}

/**
 * A sort order on its own button, for a list that sorts without other filters. The board keeps
 * Trending's sort inside Filters ({@link DesktopFilterPopover}); this is the same chips alone.
 */
export function DesktopSortPopover<V extends string>({ options, value, onChange, open, onOpenChange }: DesktopSortProps<V> & Readonly<{ open?: boolean; onOpenChange?: (open: boolean) => void }>) {
  const picked = options.find((option) => option.value === value);
  const on = value !== options[0]?.value;
  return (
    <div className={styles.anchor}>
      <KitPopover onOpenChange={onOpenChange} open={open}>
        <KitPopoverTrigger render={
          <IconButton aria-label={on && picked ? `Sort: ${picked.label}` : "Sort"} tone="matte" dot={on} title="Sort">
            <SortIcon />
          </IconButton>
        } />
        <KitPopoverPopup>
          <KitPopoverTitle>Sort</KitPopoverTitle>
          <Seg aria-label="Sort by" tight items={options} value={value}
            onValueChange={(next) => {
              onChange(next);
              onOpenChange?.(false);
            }} />
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}
