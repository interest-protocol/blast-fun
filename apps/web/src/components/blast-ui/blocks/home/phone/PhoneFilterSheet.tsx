"use client";

import { Button } from "@base-ui/react/button";
import { useId } from "react";

import { ChipGroup } from "../../../kit/Chip.tsx";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import type { LaneFilterGroup, LaneFilterOption } from "./home-filters.ts";
import { BoxCheck, ListGlyph, RowChevron } from "./phone-icons.tsx";
import styles from "./PhoneFilterSheet.module.css";
import { PHONE_TAB_NAME, type PhoneHomeTab } from "./PhoneTabs.tsx";

/** A row of chips with its chosen value. */
export type PhoneFilterRow = LaneFilterGroup & Readonly<{ value: string }>;

export type PhoneFilterToggle = Readonly<{ on: boolean; onChange: (on: boolean) => void }>;

export type PhoneFilterSheetProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Home lists in the user's order: the Tabs row shows their glyphs. */
  tabs: readonly PhoneHomeTab[];
  /** The Tabs row: opens the sheet that reorders the lists. Without it the row is left out. */
  onTabs?: (() => void) | null;
  /** Trending's Sort by chips; null on the other lists. */
  sort?: PhoneFilterRow | null;
  onSort?: (value: string) => void;
  /** A Launches lane's filter rows, from `LANE_FILTERS`, each with its chosen value. */
  rows?: readonly PhoneFilterRow[];
  onRow?: (key: string, value: string) => void;
  /** The New lane's Known dev box; null hides it. */
  known?: PhoneFilterToggle | null;
  /** Following's verified-teams-only switch; null hides it. */
  verified?: PhoneFilterToggle | null;
  /** Some filter is set: Reset shows beside Apply. It clears this list's filters, then the sheet closes. */
  onReset?: (() => void) | null;
}>;

/** Chip labels in their own span, as the board renders each one. */
function chips(options: readonly LaneFilterOption[]) {
  return options.map((option) => ({ value: option.value, label: <span>{option.label}</span> }));
}

/**
 * The phone Home's Filters sheet: the Tabs row, then the current list's own filters (Trending's
 * sort, a Launches lane's chip rows and Known dev, Following's Verified switch), Reset and Apply.
 * Every choice applies as it is picked; Apply closes the sheet.
 */
export function PhoneFilterSheet({ open, onOpenChange, tabs, onTabs, sort, onSort, rows = [], onRow, known, verified, onReset }: PhoneFilterSheetProps) {
  const sortLabel = useId();
  const verifiedLabel = useId();
  return (
    <KitSheet onOpenChange={onOpenChange} open={open}>
      <KitSheetPopup>
        <KitSheetHeader title={<span>Filters</span>} />
        <div className={styles.body}>
          {onTabs ? (
            <Button aria-haspopup="dialog" className="tb-open" onClick={onTabs}>
              <span className="flt-t">Tabs</span>
              <span aria-hidden="true" className="tb-ord">
                {tabs.map((tab) => <ListGlyph key={tab} list={tab} />)}
              </span>
              <span className="vh"><span>{`Order: ${tabs.map((tab) => PHONE_TAB_NAME[tab]).join(", ")}`}</span></span>
              <RowChevron />
            </Button>
          ) : null}
          {sort ? (
            <div className="flt-g">
              <span className={`k-flabel ${styles.label}`} id={sortLabel}>Sort by</span>
              <ChipGroup aria-labelledby={sortLabel} className="tr-srt" onValueChange={(value) => onSort?.(value)} options={chips(sort.options)} value={sort.value} />
            </div>
          ) : null}
          {rows.map((row) => (
            <div className="flt-g" key={row.key}>
              <span aria-hidden="true" className={`k-flabel ${styles.label}`}><span>{row.label}</span></span>
              <ChipGroup
                aria-label={row.label}
                className="flt-opts"
                onValueChange={(value) => onRow?.(row.key, value)}
                options={chips(row.options)}
                value={row.value}
              />
            </div>
          ))}
          {known ? (
            <Button aria-checked={known.on} className="flt-ck" onClick={() => known.onChange(!known.on)} role="checkbox">
              <i aria-hidden="true"><BoxCheck /></i>Known dev
            </Button>
          ) : null}
          {verified ? (
            <div className="flt-ver">
              <span><span className="flt-t" id={verifiedLabel}>Verified</span></span>
              <Switch aria-labelledby={verifiedLabel} checked={verified.on} onCheckedChange={verified.onChange} />
            </div>
          ) : null}
        </div>
        <div className="k-actions">
          {onReset ? <KitSheetClose className="k-btn xl" onClick={onReset}>Reset</KitSheetClose> : null}
          <KitSheetClose className="k-btn pri xl">Apply</KitSheetClose>
        </div>
      </KitSheetPopup>
    </KitSheet>
  );
}
