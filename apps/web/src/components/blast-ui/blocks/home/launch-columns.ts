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

/** The columns with `column` in place `to`. One that was not there comes in where it is put among them, while there is room. */
export function placeColumn(columns: readonly LaunchColumn[], column: LaunchColumn, to: number): readonly LaunchColumn[] {
  if (!columns.includes(column) && (to >= columns.length || columns.length >= MOST_COLUMNS)) return columns;
  return columns.filter((one) => one !== column).toSpliced(to, 0, column);
}

/** The columns without `column`. The last one stays. */
export const removeColumn = (columns: readonly LaunchColumn[], column: LaunchColumn): readonly LaunchColumn[] =>
  columns.length > 1 ? columns.filter((one) => one !== column) : columns;

/** What a column's rows show besides the picture and the ticker, which stay. */
export const COLUMN_PARTS = ["graph", "cap", "change", "details", "links", "buy"] as const;
export type ColumnPart = (typeof COLUMN_PARTS)[number];
/** The lists whose rows have parts: the columns, and the phone's own Trending. */
export type RowList = LaunchColumn | "trending";
const ROW_LISTS: readonly RowList[] = [...LAUNCH_COLUMNS, "trending"];
/** The parts each list leaves out, where the reader changed them. Any other has the density's own (`startParts`). */
export type HiddenParts = Readonly<Partial<Record<RowList, readonly ColumnPart[]>>>;
export const NO_PARTS: readonly ColumnPart[] = [];
/** Focus starts with the picture, the ticker, the figures and one quiet line. The rest is a press away (Jose, 2026-12-31). */
const FOCUS_PARTS: readonly ColumnPart[] = ["graph", "links"];
/** What rows leave out until the reader changes it. */
export const startParts = (focus: boolean): readonly ColumnPart[] => focus ? FOCUS_PARTS : NO_PARTS;

/** Live lists trades and not coins, so it has none of these. */
export const hasParts = (column: RowList): boolean => column !== "live";
/** Every list a phone's rows can stand in. */
export const PART_LISTS: readonly RowList[] = ROW_LISTS.filter(hasParts);

/** `parts` left out of these lists, in place of what they left out before. `start` is what they leave out untouched. */
export function hideParts(hidden: HiddenParts, columns: readonly RowList[], parts: readonly ColumnPart[], start: readonly ColumnPart[] = NO_PARTS): HiddenParts {
  const next = { ...hidden };
  const left = new Set(parts);
  const sorted = COLUMN_PARTS.filter((part) => left.has(part));
  for (const column of columns.filter(hasParts)) {
    if (sorted.join() === start.join()) delete next[column];
    else next[column] = sorted;
  }
  return next;
}

/** The parts as the cookie keeps them, by where each stands in `COLUMN_PARTS`: `{ new: "05" }`. */
export const partsText = (hidden: HiddenParts): Record<string, string> =>
  Object.fromEntries(Object.entries(hidden).map(([column, parts]) => [column, parts.map((part) => COLUMN_PARTS.indexOf(part)).join("")]));

/** One list's parts as `partsText` writes them, or as the browser history keeps them; null for anything else. */
function partsIn(left: unknown): readonly ColumnPart[] | null {
  if (typeof left !== "string" && !Array.isArray(left)) return null;
  const parts = COLUMN_PARTS.filter((part, at) => left.includes(typeof left === "string" ? String(at) : part));
  const own = typeof left === "string" ? parts.map((part) => COLUMN_PARTS.indexOf(part)) : parts;
  return own.join() === [...left].join() ? parts : null;
}

/** Those parts back, from the cookie's text or the browser history's lists; null when nothing readable differs from `start`. */
export function savedParts(value: unknown, start: readonly ColumnPart[] = NO_PARTS): HiddenParts | null {
  if (typeof value !== "object" || value === null) return null;
  const saved = value as Record<string, unknown>;
  const hidden = ROW_LISTS.reduce<HiddenParts>((all, column) => {
    const left = partsIn(saved[column]);
    return left ? hideParts(all, [column], left, start) : all;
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
