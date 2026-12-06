"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { ChipGroup } from "../../../kit/Chip.tsx";
import { FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { FiltersIcon, SearchIcon, SortIcon } from "../../../kit/icons.tsx";
import { KeyChip } from "../../../kit/KeyChip.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTrigger } from "../../../kit/KitDialog.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { capNumber } from "../dollar-text.ts";
import { HomeMoneyRange, MARKET_CAP_RANGE, type MoneyRange } from "../HomeMoneyRange.tsx";
import styles from "./DesktopSearch.module.css";
import { useLandFocus } from "./land-focus.ts";

export type DesktopSearchProps = Readonly<{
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
export function DesktopSearch({ query, onQueryChange, open, onOpenChange, onOpenChangeComplete, hotkey, listId, activeId, onKeyDown, children }: DesktopSearchProps) {
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const from = useRef<HTMLElement | null>(null);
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
    <KitDialog open={open} onOpenChange={changeOpen} onOpenChangeComplete={(next) => {
      const field = input.current;
      if (next && field && !field.closest('[role="dialog"]')?.contains(document.activeElement)) {
        field.focus({ preventScroll: true });
      }
      onOpenChangeComplete?.(next);
    }}>
      <KitDialogTrigger
        aria-keyshortcuts={hotkey}
        className={`hm-srch k-field md ${styles.searchTrigger}`}
        data-home-search-trigger={listId}
        ref={trigger}
      >
        <SearchIcon />
        <span>Search coins, people</span>
        {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
      </KitDialogTrigger>
      <KitDialogPopup
        className={styles.searchDialog}
        finalFocus={() => from.current?.isConnected ? from.current : trigger.current}
        initialFocus={input}
        wide
      >
        <KitDialogHeader title="Search" />
        <FieldBox size="md">
          <SearchIcon />
          <FieldBoxInput
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={listId ? open : undefined}
            aria-label="Search coins, people and posts"
            autoComplete="off"
            enterKeyHint="go"
            onChange={(event) => onQueryChange(event.target.value.slice(0, 64))}
            onKeyDown={onKeyDown}
            placeholder="Search coins, people and posts"
            ref={input}
            role={listId ? "combobox" : undefined}
            spellCheck={false}
            value={query}
          />
        </FieldBox>
        {children}
      </KitDialogPopup>
    </KitDialog>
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

/** One sort order: its value and its one-word name ("Gainers"). */
export type DesktopSortOption<V extends string> = Readonly<{ value: V; label: string }>;

/** Trending's orders on the board, the first is the default. */
export const TRENDING_SORTS = [
  { value: "trending", label: "Trending" },
  { value: "gainers", label: "Gainers" },
  { value: "volume", label: "Volume" },
  { value: "marketCap", label: "Market cap" },
  { value: "newest", label: "Newest" },
] as const satisfies readonly DesktopSortOption<string>[];

export type DesktopSortProps<V extends string> = Readonly<{
  options: readonly DesktopSortOption<V>[];
  value: V;
  onChange: (value: V) => void;
}>;

/** Every Home list but Trending: market cap and the day's volume. */
export const HOME_RANGES: readonly MoneyRange[] = [
  MARKET_CAP_RANGE,
  { id: "vol", label: "Volume 24h", low: 0, high: 500_000, placeholder: "e.g. 5K, 100K" },
];

/** Trending holds Sui coins too, so its ranges run to billions, and it adds liquidity; volume is over its timeframe. */
export function trendingRanges(timeframe: string): readonly MoneyRange[] {
  return [
    { id: "mc", label: "Market cap", low: 1_000, high: 10_000_000_000, placeholder: "e.g. 10K, 1B" },
    { id: "vol", label: `Volume ${timeframe}`, low: 0, high: 500_000_000, placeholder: "e.g. 5K, 10M" },
    { id: "liq", label: "Liquidity", low: 0, high: 100_000_000, placeholder: "e.g. 5K, 1M" },
  ];
}

/** The ranges as typed ("10K", "1M"), by range id. Empty or missing is open. */
export type DesktopRangeValues = Readonly<Record<string, Readonly<{ min?: string; max?: string }>>>;

export type DesktopFilterPopoverProps<V extends string> = Readonly<{
  ranges: readonly MoneyRange[];
  values: DesktopRangeValues;
  onRangeChange: (id: string, end: "min" | "max", text: string) => void;
  /** Verified teams only; leave out to hide the switch (Trending). */
  verifiedOnly?: boolean;
  onVerifiedOnlyChange?: (on: boolean) => void;
  /** Trending's sort orders, at the top. */
  sort?: DesktopSortProps<V>;
  /** Clears every filter (and the sort); the popover closes. */
  onReset: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

/**
 * Home's Filters (`hm-flt`): the raised button with the pink dot while anything is set, and its
 * popover: Trending's sort chips, a Min and Max box per range, Verified, Reset and Apply. Ranges
 * apply as typed; Apply only closes.
 */
export function DesktopFilterPopover<V extends string>({ ranges, values, onRangeChange, verifiedOnly, onVerifiedOnlyChange, sort, onReset, open, onOpenChange }: DesktopFilterPopoverProps<V>) {
  const id = useId();
  const rangeOn = ranges.some(({ id: key }) => capNumber(values[key]?.min) !== null || capNumber(values[key]?.max) !== null);
  const sorted = sort && sort.value !== sort.options[0]?.value ? sort.options.find((option) => option.value === sort.value) : undefined;
  const label = filterLabel({ sorted: sorted?.label, verifiedOnly: !!verifiedOnly, rangeOn });
  const on = !!sorted || !!verifiedOnly || rangeOn;
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const actions = useRef<HTMLDivElement>(null);
  // The board lands on the chosen sort, else the Verified switch, else the first button.
  useLandFocus(shown, actions, '[role="radio"][aria-checked="true"], [role="switch"], .k-btn');
  return (
    <div className={styles.anchor}>
      <KitPopover open={shown}
        onOpenChange={(next) => {
          setOwn(next);
          onOpenChange?.(next);
        }}>
        <KitPopoverTrigger render={
          <IconButton aria-label={label} className="hm-flt" dot={on} title="Filters" tone="raised">
            <FiltersIcon />
          </IconButton>
        } />
        <KitPopoverPopup>
          <KitPopoverTitle>Filters</KitPopoverTitle>
          {sort ? (
            <div className="flt-g">
              <span className={`k-flabel ${styles.soft}`} id={`${id}-sort`}>Sort</span>
              <ChipGroup aria-labelledby={`${id}-sort`} className="tr-srt" options={sort.options} value={sort.value} onValueChange={sort.onChange} />
            </div>
          ) : null}
          {ranges.map((range) => (
            <HomeMoneyRange bounds={values[range.id]} key={range.id} range={range}
              onChange={(end, text) => onRangeChange(range.id, end, text)} />
          ))}
          {verifiedOnly !== undefined ? (
            <div className="flt-ver">
              <span><span className="flt-t" id={`${id}-ver`}>Verified</span></span>
              <Switch aria-labelledby={`${id}-ver`} checked={verifiedOnly} onCheckedChange={(next) => onVerifiedOnlyChange?.(next)} />
            </div>
          ) : null}
          <div className="k-actions" ref={actions}>
            <KitButton className={`lead ${styles.reset}`} variant="text"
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
function filterLabel({ sorted, verifiedOnly, rangeOn }: Readonly<{ sorted?: string; verifiedOnly: boolean; rangeOn: boolean }>): string {
  const parts = [sorted ? `sorted by ${sorted}` : "", verifiedOnly ? "verified teams only" : "", rangeOn ? "range set" : ""].filter(Boolean);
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
          <IconButton aria-label={on && picked ? `Sort: ${picked.label}` : "Sort"} dot={on} title="Sort" tone="raised">
            <SortIcon />
          </IconButton>
        } />
        <KitPopoverPopup>
          <KitPopoverTitle>Sort</KitPopoverTitle>
          <ChipGroup aria-label="Sort by" className="tr-srt" options={options} value={value}
            onValueChange={(next) => {
              onChange(next);
              onOpenChange?.(false);
            }} />
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}
