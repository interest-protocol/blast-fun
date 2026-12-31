"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { useId, useRef, useState } from "react";

import { ChipGroup } from "../../../kit/Chip.tsx";
import { type KitSheetHandle, KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { capRangeError, capNumber, exactRangeText } from "../dollar-text.ts";
import { ColumnParts, type ColumnPartsProps } from "../desktop/ColumnParts.tsx";
import { filterName } from "../filter-name.ts";
import { MoneyRangeField } from "../MoneyRangeField.tsx";
import { MARKET_CAP_RANGE, type MoneyRange } from "../money-range.ts";
import { ANY, chipOptions, type LaneFilterGroup, type LaneFilterOption } from "./home-filters.ts";
import { NextIcon, PlusIcon, ReplyIcon, TrendIcon } from "../../../Icons.tsx";
import styles from "./PhoneFilterSheet.module.css";
import { PHONE_TAB_NAME, type PhoneHomeTab } from "./PhoneTabs.tsx";

/** The Home lists, as the Tabs row shows their order. */
const LIST_ICON = { launches: PlusIcon, trending: TrendIcon, posts: ReplyIcon } as const satisfies Record<PhoneHomeTab, unknown>;

/** A row of chips with its chosen value. */
export type PhoneFilterRow = LaneFilterGroup & Readonly<{ value: string }>;

export type PhoneFilterToggle = Readonly<{ on: boolean; onChange: (on: boolean) => void }>;

export type PhoneFilterSheetProps = Readonly<{
  handle?: KitSheetHandle;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Home lists in the user's order: the Tabs row shows their glyphs. */
  tabs: readonly PhoneHomeTab[];
  /** The Tabs row: opens the sheet that reorders the lists. Without it the row is left out. */
  onTabs?: (() => void) | null;
  /** Trending's Sort by chips; null on the other lists. */
  sort?: PhoneFilterRow | null;
  onSort?: (value: string) => void;
  /** Rows of chips: a Launches lane's, from `LANE_FILTERS`, or Trending's age, each with its chosen value. */
  rows?: readonly PhoneFilterRow[];
  onRow?: (key: string, value: string) => void;
  /** A Launches lane's saved choices, with its market-cap amounts in whole dollars. */
  marketCap?: Readonly<{
    bounds: Readonly<Record<string, string>>;
    onChange: (bounds: Readonly<Record<string, string>>) => void;
  }>;
  /** Trending's dollar ranges, each end as typed. */
  ranges?: Readonly<{ list: readonly MoneyRange[]; values: Readonly<Record<string, Readonly<{ min?: string; max?: string }>>>; onChange: (id: string, end: "min" | "max", text: string) => void }>;
  /** A Launches lane's verified-teams-only switch; null hides it. */
  verified?: PhoneFilterToggle | null;
  /** The rows picked but not applied, by key ("mc" and "known" among them): each says so in its name. */
  notApplied?: ReadonlySet<string>;
  /** What this list's rows show, under its filters; null in the grid, whose cards have none of it. */
  parts?: ColumnPartsProps | null;
  /** Clears this list's filters, then the sheet closes; null while none is set (Reset shows, disabled). */
  onReset?: (() => void) | null;
}>;

function laneCapText(text: string | undefined) {
  const value = capNumber(text);
  return value === null ? undefined : exactRangeText(value);
}

/** Chip labels in their own span, as the board renders each one. */
function chips(options: readonly LaneFilterOption[]) {
  return options.map((option) => ({ value: option.value, label: <span>{option.label}</span> }));
}

/**
 * The phone Home's Filters sheet: the Tabs row, then the current list's own filters (Trending's
 * sort, ranges and age, or a Launches lane's chip rows and Verified switch), Reset and Apply.
 * Every choice applies as it is picked; Apply closes the sheet.
 */
export function PhoneFilterSheet({ handle, open, onOpenChange, tabs, onTabs, sort, onSort, rows = [], onRow, marketCap, ranges, verified, notApplied, parts, onReset }: PhoneFilterSheetProps) {
  const applyRef = useRef<HTMLButtonElement>(null);
  const maxRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  if (!open && draft) setDraft(null);
  const caps = draft ?? marketCap?.bounds;
  const error = capRangeError(caps?.mcMin, caps?.mcMax);
  const sortLabel = useId();
  const verifiedLabel = useId();
  const named = (key: string, label: string) => filterName(label, notApplied?.has(key));
  // Each row's value when the sheet opened. A chip of its own stays while the sheet is open, so picking
  // another chip does not slide the row under the finger, and the trader can pick it again.
  const [opened, setOpened] = useState<Readonly<{ open: boolean; held: Readonly<Record<string, string>> }>>({ open: false, held: {} });
  if (opened.open !== open) setOpened({ open, held: open ? Object.fromEntries(rows.map((row) => [row.key, row.value])) : {} });
  return (
    <KitSheet handle={handle} onOpenChange={onOpenChange} open={open}
      onOpenChangeComplete={(opened) => {
        // A phone browser may leave focus on the trigger during the opening transition.
        const apply = applyRef.current;
        if (opened && apply && !apply.closest('[role="dialog"]')?.contains(document.activeElement)) {
          apply.focus({ preventScroll: true });
        }
      }}>
      <KitSheetPopup initialFocus={applyRef} finalFocus>
        <KitSheetHeader title="Filters" />
        <div className={styles.body}>
          {onTabs ? (
            <BoardAction surface="openTab" aria-haspopup="dialog" onClick={onTabs}>
              <span className="flt-t">Tabs</span>
              <span aria-hidden="true" className="tb-ord">
                {tabs.map((tab) => { const Glyph = LIST_ICON[tab]; return <Glyph key={tab} />; })}
              </span>
              <span className="vh"><span>{`Order: ${tabs.map((tab) => PHONE_TAB_NAME[tab]).join(", ")}`}</span></span>
              <NextIcon className="tb-chv" />
            </BoardAction>
          ) : null}
          {sort ? (
            <div className="flt-g">
              <span className={clsx("k-flabel", styles.label)} id={sortLabel}>Sort by</span>
              <ChipGroup aria-labelledby={sortLabel} className={kitSlots.trendingSort} onValueChange={(value) => onSort?.(value)} options={chips(sort.options)} value={sort.value} />
            </div>
          ) : null}
          {marketCap ? <MoneyRangeField error={error} maxRef={maxRef} bounds={{ min: laneCapText(caps?.mcMin), max: laneCapText(caps?.mcMax) }} range={{ ...MARKET_CAP_RANGE, label: named("mc", MARKET_CAP_RANGE.label) }}
            onChange={(end, text) => {
              const key = end === "min" ? "mcMin" : "mcMax";
              const amount = capNumber(text);
              const bounds = { mcMin: caps?.mcMin, mcMax: caps?.mcMax };
              if (text === "") delete bounds[key];
              else if (amount !== null) bounds[key] = String(amount);
              else return;
              const next = { ...marketCap.bounds };
              for (const end of ["mcMin", "mcMax"] as const) {
                if (bounds[end] === undefined) delete next[end];
                else next[end] = bounds[end];
              }
              if (capRangeError(next.mcMin, next.mcMax)) setDraft(next);
              else {
                setDraft(null);
                marketCap.onChange(next);
              }
            }} /> : null}
          {ranges?.list.map((range) => <MoneyRangeField bounds={ranges.values[range.id]} key={range.id} range={range}
            onChange={(end, text) => ranges.onChange(range.id, end, text)} />)}
          {rows.filter((row) => !marketCap || (row.key !== "mcMin" && row.key !== "mcMax")).map((row) => (
            <div className="flt-g" key={row.key}>
              <span aria-hidden="true" className={clsx("k-flabel", styles.label)}><span>{named(row.key, row.label)}</span></span>
              <ChipGroup
                aria-label={named(row.key, row.label)}
                className={kitSlots.filterOptions}
                onValueChange={(value) => onRow?.(row.key, value)}
                options={chips(chipOptions(row, [opened.held[row.key] ?? ANY, row.value]))}
                value={row.value}
              />
            </div>
          ))}
          {verified ? (
            <div className="flt-ver">
              <span><span className="flt-t" id={verifiedLabel}>{named("known", "Verified")}</span></span>
              <Switch aria-labelledby={verifiedLabel} checked={verified.on} onCheckedChange={verified.onChange} />
            </div>
          ) : null}
          {parts ? <div className={styles.show}><ColumnParts phone {...parts} /></div> : null}
        </div>
        <div className="k-actions">
          {/* Always drawn, so Apply keeps its width as filters go on and off; nothing to clear disables it. */}
          <KitSheetClose className={kitSlots.action} disabled={!onReset} onClick={onReset ?? undefined}>Reset</KitSheetClose>
          <KitButton ref={applyRef} variant="primary" size="xl" onClick={() => error ? maxRef.current?.focus() : onOpenChange(false)}>Apply</KitButton>
        </div>
      </KitSheetPopup>
    </KitSheet>
  );
}
