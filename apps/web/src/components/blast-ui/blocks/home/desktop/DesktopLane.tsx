"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { decimalText, keepCaret } from "#web/lib/decimal-input.ts";
import { Children, useId, useState, type ChangeEvent, type ReactNode } from "react";

import { Chip } from "../../../kit/Chip.tsx";
import { FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { FollowingIcon, PeopleIcon, PieIcon, SlidersIcon, TrendIcon } from "../../../Icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitMenu, KitMenuItem, KitMenuPopup, KitMenuRadioGroup, KitMenuRadioItem, KitMenuSeparator, KitMenuTrigger, KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { filterName } from "../filter-name.ts";
import { FiltersOn, type FilterOn } from "../FiltersOn.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { COLUMN_WORD, isStage, LAUNCH_COLUMNS, NO_PARTS, type ColumnList, type ColumnPart, type LaunchColumn } from "../launch-columns.ts";
import { StageIcon } from "../StageIcon.tsx";
import { boxText, capRangeError } from "../dollar-text.ts";
import type { DesktopLaneKey } from "./DesktopCoinRow.tsx";
import styles from "./DesktopLane.module.css";

/**
 * One lane's filters. Every field left out is off. The screen applies them to its rows;
 * the lane only draws and edits them.
 */
export type DesktopLaneFilter = Readonly<{
  /** Launched within, minutes. */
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
  /** Volume over 24 hours at least, dollars. */
  volume?: number;
  /** Liquidity at least, dollars. */
  liquidity?: number;
  /** Top 10 holders' share at most, percent (Graduating). */
  top10Max?: number;
  /** Last trade within, minutes (Graduated). */
  lastTrade?: number;
  /** Verified teams only (every lane). */
  verified?: boolean;
}>;

export type ChipField = "age" | "holders" | "devMax" | "progress" | "volume" | "liquidity" | "top10Max" | "lastTrade";
export type LaneFilterName = ChipField | "marketCap" | "verified";
type FilterGroup = Readonly<{ field: ChipField; label: string; options: readonly (readonly [number, string])[] }> | "marketCap";

/** Each lane filters on what it is for, in the board's order. */
const GROUPS: Record<DesktopLaneKey, readonly FilterGroup[]> = {
  new: [
    { field: "age", label: "Launched within", options: [[5, "5m"], [15, "15m"], [60, "1h"], [1440, "24h"]] },
    "marketCap",
    { field: "volume", label: "Volume 24h", options: [[100, "$100+"], [1000, "$1K+"], [5000, "$5K+"]] },
    { field: "liquidity", label: "Liquidity", options: [[500, "$500+"], [1000, "$1K+"], [5000, "$5K+"]] },
    { field: "holders", label: "Holders", options: [[25, "25+"], [50, "50+"], [100, "100+"]] },
    { field: "devMax", label: "Dev max", options: [[5, "5%"], [10, "10%"], [20, "20%"]] },
  ],
  graduating: [
    { field: "progress", label: "Bonding progress", options: [[50, "50%+"], [75, "75%+"], [90, "90%+"]] },
    { field: "age", label: "Launched within", options: [[60, "1h"], [1440, "24h"], [10080, "7d"]] },
    "marketCap",
    { field: "volume", label: "Volume 24h", options: [[1000, "$1K+"], [5000, "$5K+"], [20000, "$20K+"]] },
    { field: "liquidity", label: "Liquidity", options: [[1000, "$1K+"], [5000, "$5K+"], [10000, "$10K+"]] },
    { field: "holders", label: "Holders", options: [[50, "50+"], [100, "100+"], [250, "250+"]] },
    { field: "top10Max", label: "Top 10 max", options: [[20, "20%"], [30, "30%"], [50, "50%"]] },
  ],
  graduated: [
    { field: "age", label: "Launched within", options: [[1440, "24h"], [10080, "7d"], [43200, "30d"]] },
    "marketCap",
    { field: "volume", label: "Volume 24h", options: [[5000, "$5K+"], [25000, "$25K+"], [100000, "$100K+"]] },
    { field: "liquidity", label: "Liquidity", options: [[10000, "$10K+"], [50000, "$50K+"], [100000, "$100K+"]] },
    { field: "holders", label: "Holders", options: [[250, "250+"], [500, "500+"], [1000, "1K+"]] },
    { field: "lastTrade", label: "Last trade", options: [[1, "1m"], [5, "5m"], [60, "1h"]] },
  ],
};

const MARKET_CAP_HINT: Record<DesktopLaneKey, readonly [string, string]> = {
  new: ["5K", "50K"],
  graduating: ["5K", "15K"],
  graduated: ["50K", "1M"],
};

export type DesktopLaneProps = Readonly<{
  lane: LaunchColumn;
  /** Puts another list in this column, from its name. Left out, the name is only a title. */
  pick?: ColumnPick;
  /** What the two figures at the end of every row are; null where a row has none. */
  figures?: "MCap · 24h" | "Worth · Gain" | "Worth · 24h" | null;
  /** What the rows leave out (`ColumnParts`). */
  hidden?: readonly ColumnPart[];
  /** The Filters button and popover of one of Blast's stages (`LaneFiltersPopover`), a list's own (`ColumnPartsPopover`), or Live's All and Following. */
  filters?: ReactNode;
  /** Those that are on, under the title (`FiltersOn`). */
  filtersOn?: readonly FilterOn[];
  /** More rows are on their way: the spinner row closes the lane. */
  loading?: boolean;
  empty: ReactNode;
  notice?: ReactNode;
  /** The rows (`DesktopCoinRow`). None, and not loading, shows the stage’s empty state. */
  children?: ReactNode;
}>;

export type ColumnPick = Readonly<{
  onPick: (column: LaunchColumn) => void;
  /** Trades places with the column before or after it. Left out at that end of the board. */
  onLeft?: () => void;
  onRight?: () => void;
  /** Takes the column off the board; left out for the only one. */
  onRemove?: () => void;
  /** Back to New, Bonding and Graduated; left out while the columns are those. */
  onReset?: () => void;
}>;

const LIST_ICON: Readonly<Record<ColumnList, ReactNode>> = {
  movers: <TrendIcon size={18} />, holders: <PeopleIcon size={18} />, following: <FollowingIcon size={18} />, positions: <PieIcon size={18} />, live: <i aria-hidden="true" className={styles.dot} />,
};

/** The column's name, which opens the lists that can take its place, and what else can be done with the column. */
function ColumnName({ lane, pick: { onPick, onLeft, onRight, onRemove, onReset } }: Readonly<{ lane: LaunchColumn; pick: ColumnPick }>) {
  const title = COLUMN_WORD[lane];
  return <KitMenu>
    <KitMenuTrigger render={<DisclosureButton aria-label={`${title}, change this column`} size="sm" variant="heading">{title}</DisclosureButton>} />
    <KitMenuPopup aria-label={`Change ${title}`} className={kitSlots.accountMenu} placement="below-start">
      <KitMenuRadioGroup label="Show in this column" onValueChange={onPick} value={lane}>
        {LAUNCH_COLUMNS.map((column) => <KitMenuRadioItem key={column} value={column}>{COLUMN_WORD[column]}</KitMenuRadioItem>)}
      </KitMenuRadioGroup>
      {(onLeft || onRight || onRemove || onReset) && <KitMenuSeparator />}
      {onLeft && <KitMenuItem onClick={onLeft}>Move left</KitMenuItem>}
      {onRight && <KitMenuItem onClick={onRight}>Move right</KitMenuItem>}
      {onRemove && <KitMenuItem onClick={onRemove}>Remove column</KitMenuItem>}
      {onReset && <KitMenuItem onClick={onReset}>Back to Blast’s columns</KitMenuItem>}
    </KitMenuPopup>
  </KitMenu>;
}

/**
 * One desktop Home lane: the heading, whose name can put another list here, with its Filters button, then the rows. The
 * filters apply as they change, and the dot marks any on.
 */
export function DesktopLane({ lane, pick, figures = "MCap · 24h", hidden = NO_PARTS, filters, filtersOn = [], loading = false, empty: emptyLine, notice, children }: DesktopLaneProps) {
  const title = COLUMN_WORD[lane];
  const empty = Children.toArray(children).length === 0;
  const left = new Set(hidden);
  const legend = figures?.split(" · ").filter((_, at) => !left.has(at ? "change" : "cap")).join(" · ");
  return (
    // `lane-col` makes the lane the container its rows read their width from: a row gives the
    // name the chart's room before the lane runs out, and drops the chart under 366px.
    // `k-card m list` is the board's module surface at its 4px padding: 8px would move every
    // row-level container query by that much and cost the third lane its 1220px window.
    <div className={clsx("lane-col k-card m list", styles.lane)} data-hide={hidden.length ? hidden.join(" ") : undefined}>
      <div className={clsx("lane-hd", styles.header)} data-stage={lane}>
        <h3 className={clsx("lane-h", styles.title)} data-lane-sign={lane}>
          {isStage(lane) ? <StageIcon stage={lane} /> : LIST_ICON[lane]}
          {pick ? <ColumnName lane={lane} pick={pick} /> : title}
        </h3>
        {/* What the two figures at the end of every row are. Hidden from a reader who listens: every
            row already speaks its figures by name in its own label, so saying it again here
            would only be heard between the lane's name and its filter button. */}
        {legend && <span aria-hidden="true" className={clsx("lane-tf", styles.metrics)}>{legend}</span>}
        {filters}
      </div>
      <FiltersOn className={styles.on} filters={filtersOn} />
      {notice}
      {empty && !loading ? (typeof emptyLine === "string" ? <HomeEmpty title={emptyLine} /> : emptyLine) : null}
      {children}
      {/* Empty and reading is the first page, so it stands in for a screenful; otherwise it is the
          next page, and two rows are enough to say more is coming. */}
      {loading ? <SkeletonRows count={empty ? 4 : 2} label={`Loading ${title}`} /> : null}
    </div>
  );
}

export type LaneFiltersPopoverProps = Readonly<{
  lane: DesktopLaneKey;
  filter: DesktopLaneFilter;
  /** The lane's whole filter after a change, and which of its fields the trader changed. */
  onFilterChange: (next: DesktopLaneFilter, changed: readonly (keyof DesktopLaneFilter)[]) => void;
  /** Filter rows the screen cannot apply: left out of the popover. */
  hidden?: readonly ChipField[];
  /** The filters picked but not applied: each says so in its name. */
  notApplied?: ReadonlySet<LaneFilterName>;
  /** What the rows show (`ColumnParts`), under the filters. */
  parts?: ReactNode;
  /** Controlled, so one lane's popover is open at a time. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Where the button sits: in the lane's title row, or in the tabs row's Filters slot, where the grid
   * view (one lane's cards, no lane titles) reaches the chosen lane's filters.
   */
  place: "lane" | "tabs";
}>;

/** A lane's Filters button and popover: the same filters from the lane's title or the tabs row. */
export function LaneFiltersPopover({ lane, filter, onFilterChange, hidden = [], notApplied, parts, open, onOpenChange, place }: LaneFiltersPopoverProps) {
  const title = COLUMN_WORD[lane];
  const on = isFilterOn(filter);
  const label = `Filters for ${title}${on ? ", on" : ""}`;
  return (
    <div className={styles.anchor}>
      <KitPopover onOpenChange={onOpenChange} open={open}>
        <KitPopoverTrigger render={place === "lane"
          ? <IconButton aria-label={label} className={kitSlots.laneFilter} dot={on} size="xs" title="Filters" tone="muted"><SlidersIcon /></IconButton>
          : <IconButton aria-label={label} className={kitSlots.filterButton} tone="matte" dot={on} title="Filters"><SlidersIcon /></IconButton>} />
        <KitPopoverPopup aria-label={`Filters for ${title}`} className={clsx(kitSlots.lanePopup, styles.panel)}>
          <LaneFilters filter={filter} hidden={hidden} lane={lane} notApplied={notApplied} on={on} onChange={onFilterChange} />
          {parts && <div className={styles.show}>{parts}</div>}
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}

/** Any filter set. */
export function isFilterOn(filter: DesktopLaneFilter): boolean {
  return Object.values(filter).some((value) => value !== undefined && value !== "" && value !== false);
}

type LaneFiltersProps = Readonly<{ lane: DesktopLaneKey; filter: DesktopLaneFilter; hidden: readonly ChipField[]; notApplied?: ReadonlySet<LaneFilterName>; on: boolean; onChange: LaneFiltersPopoverProps["onFilterChange"] }>;

/** Input that puts outside text in the box at once. An IME's commit ("insertFromComposition") is typing. */
const PASTE_INPUT = new Set(["insertFromPaste", "insertFromPasteAsQuotation", "insertFromDrop", "insertFromYank"]);

/** The popover's body: preset chips (press again to clear), the market cap range and Verified. */
function LaneFilters({ lane, filter, hidden, notApplied, on, onChange }: LaneFiltersProps) {
  const id = useId();
  const named = (name: LaneFilterName, label: string) => filterName(label, notApplied?.has(name));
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
              <span className="k-flabel" id={`${id}-mc`}>{named("marketCap", "Market cap")}</span>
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
            <span className="k-flabel" id={labelId}>{named(group.field, group.label)}</span>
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
        <span><span className="flt-t" id={`${id}-ver`}>{named("verified", "Verified")}</span></span>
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
