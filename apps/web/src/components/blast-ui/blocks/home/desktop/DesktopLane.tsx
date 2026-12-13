"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { decimalText, keepCaret } from "#web/lib/decimal-input.ts";
import { Children, useId, useState, type ChangeEvent, type ReactNode } from "react";

import { Chip } from "../../../kit/Chip.tsx";
import { FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { FiltersIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { BlastGirlDance } from "../BlastGirlDance.tsx";
import { boxText, capRangeError } from "../dollar-text.ts";
import type { DesktopLaneKey } from "./DesktopCoinRow.tsx";
import styles from "./DesktopLane.module.css";

/**
 * One lane's filters. Every field left out is off. The screen applies them to its rows;
 * the lane only draws and edits them.
 */
export type DesktopLaneFilter = Readonly<{
  /** Launched within, minutes: 5, 15, 60 or 1440 (New). */
  age?: number;
  /** Market cap bounds as typed ("5K", "1.2M"); digits, a dot and K/M/B only. */
  mcMin?: string;
  mcMax?: string;
  /** Holders at least. */
  holders?: number;
  /** Dev's share at most, percent (New). */
  devMax?: number;
  /** Bonding progress at least, percent (Graduating). */
  progress?: number;
  /** Volume in the last hour at least, dollars. */
  volume1h?: number;
  /** Top 10 holders' share at most, percent (Graduating). */
  top10Max?: number;
  /** Last trade within, minutes (Graduated). */
  lastTrade?: number;
  /** Verified teams only (every lane). */
  verified?: boolean;
}>;

export type ChipField = "age" | "holders" | "devMax" | "progress" | "volume1h" | "top10Max" | "lastTrade";
type FilterGroup = Readonly<{ field: ChipField; label: string; options: readonly (readonly [number, string])[] }> | "marketCap";

/** Each lane filters on what it is for, in the board's order. */
const GROUPS: Record<DesktopLaneKey, readonly FilterGroup[]> = {
  new: [
    { field: "age", label: "Launched within", options: [[5, "5m"], [15, "15m"], [60, "1h"], [1440, "24h"]] },
    "marketCap",
    { field: "holders", label: "Holders", options: [[25, "25+"], [50, "50+"], [100, "100+"]] },
    { field: "devMax", label: "Dev max", options: [[5, "5%"], [10, "10%"], [20, "20%"]] },
  ],
  graduating: [
    { field: "progress", label: "Bonding progress", options: [[50, "50%+"], [75, "75%+"], [90, "90%+"]] },
    "marketCap",
    { field: "volume1h", label: "Volume 1h", options: [[1000, "$1K+"], [5000, "$5K+"], [20000, "$20K+"]] },
    { field: "holders", label: "Holders", options: [[50, "50+"], [100, "100+"], [250, "250+"]] },
    { field: "top10Max", label: "Top 10 max", options: [[20, "20%"], [30, "30%"], [50, "50%"]] },
  ],
  graduated: [
    "marketCap",
    { field: "volume1h", label: "Volume 1h", options: [[5000, "$5K+"], [25000, "$25K+"], [100000, "$100K+"]] },
    { field: "holders", label: "Holders", options: [[250, "250+"], [500, "500+"], [1000, "1K+"]] },
    { field: "lastTrade", label: "Last trade", options: [[1, "1m"], [5, "5m"], [60, "1h"]] },
  ],
};

const MARKET_CAP_HINT: Record<DesktopLaneKey, readonly [string, string]> = {
  new: ["5K", "50K"],
  graduating: ["5K", "50K"],
  graduated: ["50K", "1M"],
};

export type DesktopLaneProps = Readonly<{
  lane: DesktopLaneKey;
  /** The lane's one-word title: "New", "Bonding", "Graduated". */
  title: string;
  filter: DesktopLaneFilter;
  /** The lane's whole filter after a change, and which of its fields the trader changed. */
  onFilterChange: (next: DesktopLaneFilter, changed: readonly (keyof DesktopLaneFilter)[]) => void;
  /** The Filters popover, when the screen controls it (one lane popover open at a time). */
  filtersOpen?: boolean;
  onFiltersOpenChange?: (open: boolean) => void;
  /** Counts coins landing in this lane; each new count glows the title once. */
  arrival?: number;
  /** More rows are on their way: the spinner row closes the lane. */
  loading?: boolean;
  failed?: boolean;
  /** Filter rows the screen cannot apply: left out of the popover. */
  hidden?: readonly ChipField[];
  /**
   * The line over an empty lane with no filter on. Required, and deliberately so: it used to
   * default to one sentence shared by all three lanes, which named a filter nobody had set and
   * told a reader nothing about which lane was empty. An empty lane should say what will fill it.
   */
  empty: string;
  showEmptyDance?: boolean;
  notice?: ReactNode;
  /** The rows (`DesktopCoinRow`). None, and not loading, shows the empty line. */
  children?: ReactNode;
}>;

// Each stage carries the lightning bolt from the Blast helmet as a cutout.
const STAGE_ICON = {
  new: (
    <>
      <path d="M9.5 6.8C9.9 .1 15.4 6.7 18.4 4.6" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.1" />
      <path d="M19.5 0l1.1 3.1 3.3-.9-2.1 2.7 2.1 2.7-3.3-.9-1.1 3.2-1.1-3.2-3.2.9 2.1-2.7-2.1-2.7 3.2.9Z" />
      <path d="M9.5 6.4a8.6 8.6 0 1 0 0 17.2 8.6 8.6 0 1 0 0-17.2ZM12 8.7l-7.3 7.5h3.8l-1.4 5.2 7.2-7.7h-3.6Z" />
    </>
  ),
  graduating: <path d="M10.3.5c4.4 2.1 7 5.6 6.6 10 1.5-.9 2.3-2.3 2.6-3.5 5.6 9.2-.3 16.3-7.5 16.3C3.9 23.3.1 16.2 4.5 8q.4 2.3 2.3 3.6C6.5 7.3 11 5.7 10.3.5ZM14.1 8.4l-6.6 7.3H11l-1.3 5.7 6.9-7.9H13Z" />,
  graduated: <path d="M7 10C10 4.6 15.6 1.3 22.8 1.2 22.7 8.4 19.4 14 14 17l-1.1 3.6-4 2.5.4-5.5-2.9-2.9-5.5.4 2.5-4ZM17.8 5l-7.6 5.3 3.4.4-2.8 4.5 8-6-3.4-.3ZM5.6 16.8q-3 .2-4.6 6.2 6-1.6 6.2-4.6Z" />,
} satisfies Record<DesktopLaneKey, ReactNode>;

/**
 * One desktop Home lane: the stage heading with its Filters button, then the rows. The title
 * glows once when a coin lands; the filters apply as they change, and the dot marks any on.
 */
export function DesktopLane({ lane, title, filter, onFilterChange, filtersOpen, onFiltersOpenChange, arrival, loading = false, failed = false, hidden = [], empty: emptyLine, showEmptyDance = false, notice, children }: DesktopLaneProps) {
  const on = isFilterOn(filter);
  const empty = Children.toArray(children).length === 0;
  const dancing = empty && !loading && !failed && showEmptyDance && !on;
  return (
    // `lane-col` makes the lane the container its rows read their width from: a row gives the
    // name the chart's room before the lane runs out, and drops the chart under 366px.
    // `k-card m list` is the board's module surface at its 4px padding: 8px would move every
    // row-level container query by that much and cost the third lane its 1220px window.
    <div className={clsx("lane-col k-card m list", styles.lane, dancing ? styles.danceLane : "")}>
      <div className={clsx("lane-hd", styles.header)} data-stage={lane}>
        <h3 className={clsx("lane-h", styles.title)} data-glow={arrival ? (arrival % 2 ? "a" : "b") : ""}>
          <svg aria-hidden="true" fill="currentColor" fillRule="evenodd" height="19" viewBox="0 0 24 24" width="19">
            {STAGE_ICON[lane]}
          </svg>
          {title}
        </h3>
        {/* What the two figures at the end of every row are. Hidden from a reader who listens: every
            row already speaks "market cap" and "24 hours" in its own label, so saying it again here
            would only be heard between the lane's name and its filter button. */}
        <span aria-hidden="true" className={clsx("lane-tf", styles.metrics)}>MCap · 24h</span>
        <LaneFiltersPopover filter={filter} hidden={hidden} lane={lane} onFilterChange={onFilterChange} onOpenChange={onFiltersOpenChange} open={filtersOpen} place="lane" title={title} />
      </div>
      {notice}
      {empty && !loading ? <LaneEmpty dancing={dancing} filtered={on && !failed} line={emptyLine} /> : null}
      {children}
      {/* Empty and reading is the first page, so it stands in for a screenful; otherwise it is the
          next page, and two rows are enough to say more is coming. */}
      {loading ? <SkeletonRows count={empty ? 4 : 2} label={`Loading ${title}`} /> : null}
    </div>
  );
}

export type LaneFiltersPopoverProps = Pick<DesktopLaneProps, "lane" | "title" | "filter" | "onFilterChange" | "hidden"> & Readonly<{
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Where the button sits: in the lane's title row, or in the tabs row's Filters slot, where the grid
   * view (one lane's cards, no lane titles) reaches the chosen lane's filters.
   */
  place: "lane" | "tabs";
}>;

/** A lane's Filters button and popover: the same filters from the lane's title or the tabs row. */
export function LaneFiltersPopover({ lane, title, filter, onFilterChange, hidden = [], open, onOpenChange, place }: LaneFiltersPopoverProps) {
  const on = isFilterOn(filter);
  const label = `Filters for ${title}${on ? ", on" : ""}`;
  return (
    <div className={styles.anchor}>
      <KitPopover onOpenChange={onOpenChange} open={open}>
        <KitPopoverTrigger render={place === "lane"
          ? <IconButton aria-label={label} className={kitSlots.laneFilter} dot={on} size="xs" title="Filters" tone="muted"><FiltersIcon /></IconButton>
          : <IconButton aria-label={label} className={kitSlots.filterButton} dot={on} title="Filters" tone="raised"><FiltersIcon /></IconButton>} />
        <KitPopoverPopup aria-label={`Filters for ${title}`} className={kitSlots.lanePopup}>
          <LaneFilters filter={filter} hidden={hidden} lane={lane} on={on} onChange={onFilterChange} />
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}

function LaneEmpty({ dancing, filtered, line }: Readonly<{ dancing: boolean; filtered: boolean; line: string }>) {
  if (dancing) {
    return <div className={styles.danceBody}>
      <p className="sr-only">{line}</p>
      <BlastGirlDance />
    </div>;
  }
  return <p className={clsx("k-row-sub", styles.empty)}>{filtered ? "No coins match yet. Widen a filter for more." : line}</p>;
}

/** Any filter set. */
export function isFilterOn(filter: DesktopLaneFilter): boolean {
  return Object.values(filter).some((value) => value !== undefined && value !== "" && value !== false);
}

type LaneFiltersProps = Readonly<{ lane: DesktopLaneKey; filter: DesktopLaneFilter; hidden: readonly ChipField[]; on: boolean; onChange: DesktopLaneProps["onFilterChange"] }>;

/** Input that puts outside text in the box at once. An IME's commit ("insertFromComposition") is typing. */
const PASTE_INPUT = new Set(["insertFromPaste", "insertFromPasteAsQuotation", "insertFromDrop", "insertFromYank"]);

/** The popover's body: preset chips (press again to clear), the market cap range and Verified. */
function LaneFilters({ lane, filter, hidden, on, onChange }: LaneFiltersProps) {
  const id = useId();
  // What the trader is typing in a market cap box: kept as typed ("1.", "10004") while the box has
  // focus, since the saved filter reads it back in short ("1", "10K"). Leaving the box shows the filter.
  const [typing, setTyping] = useState<Partial<Record<CapBox, string>>>({});
  const set = (patch: DesktopLaneFilter) => onChange(withoutEmpty({ ...filter, ...patch }), Object.keys(patch) as (keyof DesktopLaneFilter)[]);
  const [draft, setDraft] = useState<Partial<Record<CapBox, string>> | null>(null);
  const error = capRangeError(draft?.mcMin ?? filter.mcMin, draft?.mcMax ?? filter.mcMax);
  const capBox = (box: CapBox) => ({
    "aria-invalid": box === "mcMax" && error ? true : undefined,
    "aria-describedby": box === "mcMax" && error ? id + "-error" : undefined,
    value: typing[box] ?? draft?.[box] ?? filter[box] ?? "",
    onBlur: () => setTyping((now) => ({ ...now, [box]: undefined })),
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.target;
      const before = typing[box] ?? draft?.[box] ?? filter[box] ?? "";
      const { inputType = "" } = event.nativeEvent as Partial<InputEvent>;
      // A comma keypad types the decimal mark as a comma, which `boxText` would otherwise strip ("1,5M" as 15M).
      const text = boxText(decimalText(event), PASTE_INPUT.has(inputType));
      const shown = text ?? before;
      // The caret stays where the trader is typing, not at the end of the rewritten text.
      if (shown !== input.value) keepCaret(input, (input.selectionStart ?? input.value.length) - (input.value.length - shown.length), shown);
      if (text === null) return;
      setTyping((now) => ({ ...now, [box]: text }));
      const patch = { ...draft, [box]: text };
      const next = { ...filter, ...patch };
      if (capRangeError(next.mcMin, next.mcMax)) {
        setDraft(patch);
        return;
      }
      setDraft(null);
      set(patch);
    },
  });
  const [minHint, maxHint] = MARKET_CAP_HINT[lane];
  return (
    <>
      <KitPopoverTitle>Filters</KitPopoverTitle>
      {GROUPS[lane].filter((group) => group === "marketCap" || !hidden.includes(group.field)).map((group) => {
        if (group === "marketCap") {
          return (
            <div className="lane-fg" key="mc">
              <span className="k-flabel" id={`${id}-mc`}>Market cap</span>
              <div aria-labelledby={`${id}-mc`} className="lane-mc" role="group">
                <FieldBox element="div" num size="sm">
                  <span>$</span>
                  <FieldBoxInput aria-label="Market cap at least, dollars" autoComplete="off" inputMode="decimal" placeholder={minHint} {...capBox("mcMin")} />
                </FieldBox>
                <span aria-hidden="true" className="lane-to">to</span>
                <FieldBox element="div" num size="sm">
                  <span>$</span>
                  <FieldBoxInput aria-label="Market cap at most, dollars" autoComplete="off" inputMode="decimal" placeholder={maxHint} {...capBox("mcMax")} />
                </FieldBox>
              </div>
              {error && <span className={styles.error} id={id + "-error"} role="alert">{error}</span>}
            </div>
          );
        }
        const labelId = `${id}-${group.field}`;
        return (
          <div className="lane-fg" key={group.field}>
            <span className="k-flabel" id={labelId}>{group.label}</span>
            <div aria-labelledby={labelId} className="lane-chips" role="group">
              {group.options.map(([value, label]) => {
                const pressed = filter[group.field] === value;
                return (
                  <Chip key={value} num pressed={pressed} onClick={() => set({ [group.field]: pressed ? undefined : value })}>{label}</Chip>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="flt-ver">
        <span><span className="flt-t" id={`${id}-ver`}>Verified</span></span>
        <Switch aria-labelledby={`${id}-ver`} checked={filter.verified ?? false} onCheckedChange={(verified) => set({ verified })} />
      </div>
      <div className={clsx("k-actions", styles.actions)}>
        <KitButton aria-disabled={!on} className={kitSlots.amountTrigger} variant="text" onClick={() => { setDraft(null); setTyping({}); onChange({}, Object.keys(filter) as (keyof DesktopLaneFilter)[]); }}>Reset</KitButton>
      </div>
    </>
  );
}

type CapBox = "mcMin" | "mcMax";

function withoutEmpty(filter: DesktopLaneFilter): DesktopLaneFilter {
  return Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== undefined && value !== "" && value !== false));
}
