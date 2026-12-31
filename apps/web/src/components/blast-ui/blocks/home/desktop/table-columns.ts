/** The Trending table's figure columns, in Blast's order. The place and the coin always lead. */
export const TABLE_COLUMNS = ["trend", "mc", "c1", "c2", "vol", "hold", "price", "liq", "tx", "net", "top10", "dev"] as const;
export type TableColumn = (typeof TABLE_COLUMNS)[number];

/** The reader's own table: every column in their order, and whether it shows. */
export type OwnColumns = readonly Readonly<{ id: TableColumn; on: boolean }>[];

/** Blast's order with the columns that are in sight. */
export const blastColumns = (seen: ReadonlySet<string>): OwnColumns => TABLE_COLUMNS.map((id) => ({ id, on: seen.has(id) }));

export const shownColumns = (own: OwnColumns): readonly TableColumn[] => own.filter(({ on }) => on).map(({ id }) => id);

export function moveColumn(own: OwnColumns, id: TableColumn, to: number): OwnColumns {
  const moved = own.find((column) => column.id === id);
  return moved ? own.filter((column) => column !== moved).toSpliced(to, 0, moved) : own;
}

export const switchColumn = (own: OwnColumns, id: TableColumn, on: boolean): OwnColumns =>
  own.map((column) => column.id === id ? { id, on } : column);

/** As kept on the device: a column that is off has a minus before it. */
export const columnsText = (own: OwnColumns): string => own.map(({ id, on }) => on ? id : `-${id}`).join(" ");

/** What was kept, on the device or as it is in the browser's history; null unless it names every column once and shows one. */
export function savedTable(kept: unknown): OwnColumns | null {
  const text = Array.isArray(kept) && kept.every((column) => typeof column?.id === "string") ? columnsText(kept) : kept;
  if (typeof text !== "string") return null;
  const own = text.split(" ").map((word) => ({ id: word.replace(/^-/, "") as TableColumn, on: !word.startsWith("-") }));
  const whole = own.length === TABLE_COLUMNS.length && TABLE_COLUMNS.every((id) => own.some((column) => column.id === id));
  return whole && own.some(({ on }) => on) ? own : null;
}
