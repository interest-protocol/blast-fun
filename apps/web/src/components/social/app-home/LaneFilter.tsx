"use client";

import type { ReactNode } from "react";

import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { Checkbox } from "#web/components/blast-ui/Checkbox.tsx";
import { FilterMenu } from "#web/components/blast-ui/FilterMenu.tsx";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import { readableUsd } from "#web/lib/market-format.ts";

import {
  activeFilters, COLUMN_FILTER_FIELDS, HOLDER_CHOICES, LANE_WORD, MARKET_CAP_CHOICES, NO_FILTERS, PROGRESS_CHOICES, VOLUME_CHOICES, WITHIN_CHOICES,
  type ColumnFilters,
} from "./app-home-model";

const WITHIN_WORD: Readonly<Record<ColumnFilters["within"], string>> = { any: "Any", "5m": "5 min", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };
const usdFloor = (value: number) => value ? `${readableUsd(String(value))}+` : "Any";

/** A lane's filters: the quiet round sliders button in its header (`sm`), or the 44 px one in the phone's tab row. */
export function LaneFilter({ column, filters, onChange, size }: Readonly<{
  column: AppHomeColumn;
  filters: ColumnFilters;
  onChange: (filters: ColumnFilters) => void;
  size: "sm" | "touch";
}>) {
  const fields = COLUMN_FILTER_FIELDS[column];
  const count = activeFilters(filters);
  const set = <K extends keyof ColumnFilters>(key: K, value: ColumnFilters[K]) => onChange({ ...filters, [key]: value });
  const select = (key: "minMarketCap" | "minVolume" | "minHolders" | "minProgress", label: string, choices: readonly number[], word: (value: number) => string): ReactNode =>
    <label key={key}>{label}<SelectField aria-label={label} onChange={(event) => set(key, Number(event.target.value))} value={filters[key]}>
      {choices.map((value) => <option key={value} value={value}>{word(value)}</option>)}
    </SelectField></label>;
  const within = column === "new" ? "Launched" : "Traded";
  const field: Readonly<Record<keyof ColumnFilters, () => ReactNode>> = {
    within: () => <label key="within">{within}<SelectField aria-label={within} onChange={(event) => set("within", event.target.value as ColumnFilters["within"])} value={filters.within}>
      {WITHIN_CHOICES.map((value) => <option key={value} value={value}>{WITHIN_WORD[value]}</option>)}
    </SelectField></label>,
    minMarketCap: () => select("minMarketCap", "Market cap", MARKET_CAP_CHOICES, usdFloor),
    minVolume: () => select("minVolume", "Volume", VOLUME_CHOICES, usdFloor),
    minHolders: () => select("minHolders", "Holders", HOLDER_CHOICES, (value) => value ? `${value}+` : "Any"),
    minProgress: () => select("minProgress", "Bonded", PROGRESS_CHOICES, (value) => value ? `${value}%+` : "Any"),
    knownDeployer: () => <label key="knownDeployer"><Checkbox checked={filters.knownDeployer} onChange={(event) => set("knownDeployer", event.target.checked)} />Known creator</label>,
  };
  return <FilterMenu active={count > 0} label={`${LANE_WORD[column]} filters`} quiet size={size}>
    {fields.map((key) => field[key]())}
    {count ? <Button onClick={() => onChange(NO_FILTERS)} size="sm">Reset</Button> : null}
  </FilterMenu>;
}
