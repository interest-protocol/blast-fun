import { APP_HOME_COLUMNS, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

/** The lists a Launches column can show in place of one of Blast's three stages. */
export const COLUMN_LISTS = ["movers", "holders", "following", "positions"] as const;
export type ColumnList = (typeof COLUMN_LISTS)[number];
export type LaunchColumn = AppHomeColumn | ColumnList;

/** Every list a column's name offers, Blast's stages first. */
export const LAUNCH_COLUMNS: readonly LaunchColumn[] = [...APP_HOME_COLUMNS, ...COLUMN_LISTS];

export const COLUMN_WORD: Readonly<Record<LaunchColumn, string>> = {
  new: "New", graduating: "Bonding", graduated: "Graduated",
  movers: "Movers", holders: "Most holders", following: "Following", positions: "Positions",
};

export const isStage = (column: LaunchColumn): column is AppHomeColumn => (APP_HOME_COLUMNS as readonly string[]).includes(column);

/** The columns with `pick` in place `at`. A list already on the board trades places, so none shows twice. */
export function pickColumn(columns: readonly LaunchColumn[], at: number, pick: LaunchColumn): readonly LaunchColumn[] {
  const from = columns.indexOf(pick);
  const next = columns.with(at, pick);
  return from < 0 ? next : next.with(from, columns[at]!);
}

/** Three different lists, as saved; null for anything else, and for Blast's own order. */
export function savedColumns(value: unknown): readonly LaunchColumn[] | null {
  if (!Array.isArray(value) || value.length !== APP_HOME_COLUMNS.length || new Set(value).size !== value.length) return null;
  if (!value.every((column) => LAUNCH_COLUMNS.includes(column as LaunchColumn))) return null;
  return value.every((column, at) => column === APP_HOME_COLUMNS[at]) ? null : value as LaunchColumn[];
}
