import { APP_HOME_COLUMNS, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

/** What a Launches column can show besides Blast's three stages: a list of coins, or trades as they land. */
export const COLUMN_LISTS = ["movers", "holders", "following", "positions", "live"] as const;
export type ColumnList = (typeof COLUMN_LISTS)[number];
export type LaunchColumn = AppHomeColumn | ColumnList;

/** The most columns the board holds (Jose, 2026-12-31). */
export const MOST_COLUMNS = 6;

/** How the desktop lays out more columns than fit side by side: one row that scrolls sideways, two rows, or all of them in one row. */
export const COLUMN_LAYOUTS = ["row", "rows", "fit"] as const;
export type ColumnLayout = (typeof COLUMN_LAYOUTS)[number];
/** Up to here they all fit in one row, whichever layout is picked. */
const ONE_ROW = 3;
export const hasLayouts = (columns: readonly LaunchColumn[]): boolean => columns.length > ONE_ROW;

/** Every list a column's name offers, Blast's stages first. */
export const LAUNCH_COLUMNS: readonly LaunchColumn[] = [...APP_HOME_COLUMNS, ...COLUMN_LISTS];

export const COLUMN_WORD: Readonly<Record<LaunchColumn, string>> = {
  new: "New", graduating: "Bonding", graduated: "Graduated",
  movers: "Movers", holders: "Most holders", following: "Following", positions: "Positions", live: "Live",
};

export const isStage = (column: LaunchColumn): column is AppHomeColumn => (APP_HOME_COLUMNS as readonly string[]).includes(column);

/** The columns with `pick` in place `at`. A list already on the board trades places, so none shows twice. */
export function pickColumn(columns: readonly LaunchColumn[], at: number, pick: LaunchColumn): readonly LaunchColumn[] {
  const from = columns.indexOf(pick);
  const next = columns.with(at, pick);
  return from < 0 ? next : next.with(from, columns[at]!);
}

/** The columns with one more at the end. */
export const addColumn = (columns: readonly LaunchColumn[], column: LaunchColumn): readonly LaunchColumn[] =>
  columns.length < MOST_COLUMNS && !columns.includes(column) ? [...columns, column] : columns;

/** The columns without `column`. The last one stays. */
export const removeColumn = (columns: readonly LaunchColumn[], column: LaunchColumn): readonly LaunchColumn[] =>
  columns.length > 1 ? columns.filter((one) => one !== column) : columns;

/** What a column's rows show besides the picture and the ticker, which stay. */
export const COLUMN_PARTS = ["graph", "cap", "change", "details", "links", "buy"] as const;
export type ColumnPart = (typeof COLUMN_PARTS)[number];
/** The parts each column leaves out. One that shows them all has no entry. */
export type HiddenParts = Readonly<Partial<Record<LaunchColumn, readonly ColumnPart[]>>>;
export const NO_PARTS: readonly ColumnPart[] = [];

/** Live lists trades and not coins, so it has none of these. */
export const hasParts = (column: LaunchColumn): boolean => column !== "live";

/** `parts` left out of these columns, in place of what they left out before. */
export function hideParts(hidden: HiddenParts, columns: readonly LaunchColumn[], parts: readonly ColumnPart[]): HiddenParts {
  const next = { ...hidden };
  const left = new Set(parts);
  const sorted = COLUMN_PARTS.filter((part) => left.has(part));
  for (const column of columns.filter(hasParts)) {
    if (sorted.length) next[column] = sorted;
    else delete next[column];
  }
  return next;
}

/** The parts as the cookie keeps them, by where each stands in `COLUMN_PARTS`: `{ new: "05" }`. */
export const partsText = (hidden: HiddenParts): Record<string, string> =>
  Object.fromEntries(Object.entries(hidden).map(([column, parts]) => [column, parts.map((part) => COLUMN_PARTS.indexOf(part)).join("")]));

/** Those parts back, from the cookie's text or the browser history's lists; null when nothing readable is left out. */
export function savedParts(value: unknown): HiddenParts | null {
  if (typeof value !== "object" || value === null) return null;
  const saved = value as Record<string, unknown>;
  const hidden = LAUNCH_COLUMNS.reduce<HiddenParts>((all, column) => {
    const left = saved[column];
    if (typeof left !== "string" && !Array.isArray(left)) return all;
    return hideParts(all, [column], COLUMN_PARTS.filter((part, at) => left.includes(typeof left === "string" ? String(at) : part)));
  }, {});
  return Object.keys(hidden).length ? hidden : null;
}

/** The lists as saved, each once and six at most. One this version does not know is left out, and the others stay. Null when none is left, and for Blast's own order. */
export function savedColumns(value: unknown): readonly LaunchColumn[] | null {
  if (!Array.isArray(value)) return null;
  const known = new Set<unknown>(LAUNCH_COLUMNS);
  const columns = [...new Set(value)].filter((column): column is LaunchColumn => known.has(column)).slice(0, MOST_COLUMNS);
  const own = columns.length === APP_HOME_COLUMNS.length && columns.every((column, at) => column === APP_HOME_COLUMNS[at]);
  return columns.length === 0 || own ? null : columns;
}
