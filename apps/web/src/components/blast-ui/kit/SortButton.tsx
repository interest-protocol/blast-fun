import clsx from "clsx";

export type SortButtonProps = Readonly<{
  /** The column's label ("Market cap"). */
  label: string;
  /** The column as spoken in the name ("market cap"); the label in lower case by default. */
  spoken?: string;
  /** This column's order when it sorts the table; `null` when another column does. */
  sort: "asc" | "desc" | null;
  onSort: () => void;
  /** Layout only. */
  className?: string;
}>;

/**
 * The board's table header sort (`.ct-sort`): the column label, and an arrow while it sorts the
 * table (up for lowest first). It sits inside the column header, which carries `aria-sort`.
 */
export function SortButton({ label, spoken, sort, onSort, className }: SortButtonProps) {
  const way = sort === "asc" ? ", lowest first" : sort === "desc" ? ", highest first" : "";
  return (
    <button aria-label={`Sort by ${spoken ?? label.toLowerCase()}${way}`} aria-pressed={sort !== null} className={clsx("ct-sort", className)} onClick={onSort} type="button">
      <span>{label}</span>
      {sort === null ? null : (
        <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
          <path d={sort === "asc" ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"} />
        </svg>
      )}
    </button>
  );
}
