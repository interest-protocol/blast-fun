"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { SOCIAL_TRADE_COINS_MAX_QUERY } from "@blast/core/web/contracts/trades.ts";

import { ChipGroup } from "../../../kit/Chip.tsx";
import { FieldBox, FieldBoxIcon, FieldBoxInput } from "../../../kit/Field.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { FiltersIcon, SearchIcon, SortIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitDialogHeader } from "../../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "../../../kit/KitSheet.tsx";
import { usePhoneLayout } from "../../../use-shell-prefs.ts";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { PasteChip } from "../../../kit/PasteChip.tsx";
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
    if (event.repeat || event.isComposing || typing(event.target) || overlaid(event.target)) return;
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

  return (
    <KitSheet open={open} onOpenChange={changeOpen} onOpenChangeComplete={(next) => {
      const field = input.current;
      if (next && field && !field.closest('[role="dialog"]')?.contains(document.activeElement)) {
        field.focus({ preventScroll: true });
      }
      onOpenChangeComplete?.(next);
    }}>
      {opener === undefined && <KitSheetTrigger
        aria-keyshortcuts={hotkey}
        className={clsx(kitSlots.searchTrigger, controls.control, styles.searchTrigger)}
        data-home-search-trigger={listId}
        ref={trigger}
      >
        <SearchIcon />
        <span>Search coins, people</span>
      </KitSheetTrigger>}
      <KitSheetPopup
        className={styles.searchDialog}
        finalFocus={() => from.current?.isConnected ? from.current : trigger.current}
        initialFocus={input}
        formLayout={phone ? "sheet" : "wideDialog"}
      >
        {phone ? <KitSheetHeader title="Search" /> : <KitDialogHeader title="Search" />}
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
        {children}
      </KitSheetPopup>
    </KitSheet>
  );
}

function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

/**
 * A dialog, popover or menu is open over the page, or the key landed in one. A popup fading out
 * (Base UI's `data-closed`) still holds focus for its exit, but it no longer takes keys.
 */
function overlaid(target: EventTarget | null): boolean {
  if (document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"][data-open]')) return true;
  return target instanceof Element && target.closest(':is([role="dialog"], [role="menu"], [role="listbox"]):not([data-closed])') !== null;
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
            <FiltersIcon />
          </IconButton>
        } />
        <KitPopoverPopup>
          <KitPopoverTitle>Filters</KitPopoverTitle>
          {sort ? (
            <div className="flt-g">
              <span className={clsx("k-flabel", styles.soft)} id={`${id}-sort`}>Sort</span>
              <ChipGroup aria-labelledby={`${id}-sort`} className={kitSlots.trendingSort} options={sort.options} value={sort.value} onValueChange={sort.onChange} />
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
          <ChipGroup aria-label="Sort by" className={kitSlots.trendingSort} options={options} value={value}
            onValueChange={(next) => {
              onChange(next);
              onOpenChange?.(false);
            }} />
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}
