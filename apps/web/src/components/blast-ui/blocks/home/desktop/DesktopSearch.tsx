"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { ChipGroup } from "../../../kit/Chip.tsx";
import { FieldBox, FieldBoxInput, FieldGroup, FieldInput } from "../../../kit/Field.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { FiltersIcon, SearchIcon, SortIcon } from "../../../kit/icons.tsx";
import { KeyChip } from "../../../kit/KeyChip.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import styles from "./DesktopSearch.module.css";
import { useLandFocus } from "./land-focus.ts";

export type DesktopSearchProps = Readonly<{
  query: string;
  onQueryChange: (query: string) => void;
  /** The results under the field are showing. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The key that jumps to the field from anywhere on the page ("/"); its chip sits in the field. */
  hotkey?: string;
  /** The results listbox's id and its highlighted option's id, for the combobox. */
  listId?: string;
  activeId?: string;
  /** Arrow keys and Enter for the results; Escape closes on its own. */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** The results panel, drawn under the field while open. */
  children?: ReactNode;
}>;

/**
 * Home's search field (`hm-srch`): a combobox over coins, people and posts with the "/" chip.
 * The hotkey (any case) focuses it from anywhere outside a text field, dialog or popover; Escape closes
 * the results and hands focus back, and focus or a press leaving the field and its results closes them.
 */
export function DesktopSearch({ query, onQueryChange, open, onOpenChange, hotkey, listId, activeId, onKeyDown, children }: DesktopSearchProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Where focus was when the hotkey jumped here; Escape gives it back so the page's keys work again. */
  const from = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!hotkey) return;
    const jump = (event: globalThis.KeyboardEvent) => {
      if (event.key.toUpperCase() !== hotkey.toUpperCase() || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.repeat || event.isComposing || typing(event.target) || overlaid(event.target)) return;
      event.preventDefault();
      from.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      input.current?.focus();
      onOpenChange(true);
    };
    // Capture: the field claims its key before the shell's "/" (which opens the app's search sheet) sees it.
    // So it must itself stay out of dialogs and popovers (the Hotkeys board takes keys to rebind them).
    document.addEventListener("keydown", jump, true);
    return () => document.removeEventListener("keydown", jump, true);
  }, [hotkey, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open, onOpenChange]);

  return (
    <div className="hm-sw" ref={wrap}
      // A press on the panel's plain parts (a heading, the key legend) keeps focus in the field.
      onMouseDown={(event) => {
        if (event.target instanceof Element && !event.target.closest("input, button, a, [tabindex]")) event.preventDefault();
      }}
      onBlur={(event) => {
        if (wrap.current?.contains(event.relatedTarget as Node | null)) return;
        // Focus left on its own: Escape later has nowhere to give it back to.
        from.current = null;
        if (open) onOpenChange(false);
      }}>
      <FieldBox className={open ? "hm-srch hm-sf is-open" : "hm-srch hm-sf"} size="md">
        <SearchIcon />
        <FieldBoxInput aria-activedescendant={open && activeId ? activeId : ""} aria-autocomplete="list" aria-controls={listId}
          aria-expanded={open} aria-keyshortcuts={hotkey} aria-label="Search coins, people and posts" autoComplete="off"
          placeholder="Search coins, people" ref={input} role="combobox" spellCheck={false} value={query}
          onChange={(event) => {
            onQueryChange(event.target.value.slice(0, 64));
            if (!open) onOpenChange(true);
          }}
          onFocus={() => {
            if (!open) onOpenChange(true);
          }}
          onKeyDown={(event) => {
            // During composition Escape only cancels the composition (Safari flags it with keyCode 229 only).
            if (event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              onOpenChange(false);
              const back = from.current;
              from.current = null;
              if (back?.isConnected) back.focus();
              else input.current?.blur();
              return;
            }
            onKeyDown?.(event);
          }} />
        {hotkey ? <KeyChip>{hotkey}</KeyChip> : null}
      </FieldBox>
      {open ? children : null}
    </div>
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
  if (document.querySelector('dialog[open], [aria-modal="true"]')) return true;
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

/** A range filter's look: its name, the ends of its track and the hint in its boxes. */
export type DesktopRange = Readonly<{ id: string; label: string; low: string; high: string; placeholder: string }>;

/** Every Home list but Trending: market cap and the day's volume. */
export const HOME_RANGES: readonly DesktopRange[] = [
  { id: "mc", label: "Market cap", low: "$1K", high: "$50M+", placeholder: "e.g. 10K, 1M" },
  { id: "vol", label: "Volume 24h", low: "$0", high: "$500K+", placeholder: "e.g. 5K, 100K" },
];

/** Trending holds Sui coins too, so its ranges run to billions, and it adds liquidity; volume is over its timeframe. */
export function trendingRanges(timeframe: string): readonly DesktopRange[] {
  return [
    { id: "mc", label: "Market cap", low: "$1K", high: "$10B+", placeholder: "e.g. 10K, 1B" },
    { id: "vol", label: `Volume ${timeframe}`, low: "$0", high: "$500M+", placeholder: "e.g. 5K, 10M" },
    { id: "liq", label: "Liquidity", low: "$0", high: "$100M+", placeholder: "e.g. 5K, 1M" },
  ];
}

/** The ranges as typed ("10K", "1M"), by range id. Empty or missing is open. */
export type DesktopRangeValues = Readonly<Record<string, Readonly<{ min?: string; max?: string }>>>;

export type DesktopFilterPopoverProps<V extends string> = Readonly<{
  ranges: readonly DesktopRange[];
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
  const rangeOn = ranges.some((range) => !!values[range.id]?.min || !!values[range.id]?.max);
  const sorted = sort && sort.value !== sort.options[0]?.value ? sort.options.find((option) => option.value === sort.value) : undefined;
  const label = filterLabel({ sorted: sorted?.label, sortable: !!sort, verifiedOnly: !!verifiedOnly, rangeOn });
  const on = sort ? !!sorted : !!verifiedOnly || rangeOn;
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
            <div aria-labelledby={`${id}-${range.id}`} className="flt-g" key={range.id} role="group">
              <div className="flt-hd">
                <span className={`k-flabel ${styles.soft}`} id={`${id}-${range.id}`}>{range.label}</span>
                <span className="num flt-val">Any</span>
              </div>
              <span aria-hidden="true" className="flt-rng"><i /><b className={styles.lo} /><b className={styles.hi} /></span>
              <span aria-hidden="true" className="flt-ends num"><span>{range.low}</span><span>{range.high}</span></span>
              <div className={styles.pair}>
                {(["min", "max"] as const).map((end) => (
                  <FieldGroup htmlFor={`${id}-${range.id}-${end}`} key={end} label={end === "min" ? "Min" : "Max"} tone="soft">
                    <FieldInput autoComplete="off" id={`${id}-${range.id}-${end}`} inputMode="decimal" num placeholder={range.placeholder} size="md"
                      value={values[range.id]?.[end] ?? ""} onChange={(event) => onRangeChange(range.id, end, event.target.value.trim())} />
                  </FieldGroup>
                ))}
              </div>
            </div>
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
function filterLabel({ sorted, sortable, verifiedOnly, rangeOn }: Readonly<{ sorted?: string; sortable: boolean; verifiedOnly: boolean; rangeOn: boolean }>): string {
  if (sortable) return sorted ? `Filters: sorted by ${sorted}` : "Filters";
  const parts = [verifiedOnly ? "verified teams only" : "", rangeOn ? "range set" : ""].filter(Boolean);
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
