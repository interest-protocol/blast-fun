import { ArrowDownIcon, ArrowUpIcon } from "../Icons.tsx";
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
 * The board's table header sort (`.ct-sort`): the column label, and an arrow before it while it sorts
 * the table (up for lowest first), so the label never moves. It sits inside the column header, which carries `aria-sort`.
 */
export function SortButton({ label, spoken, sort, onSort, className }: SortButtonProps) {
  const way = sort === "asc" ? ", lowest first" : sort === "desc" ? ", highest first" : "";
  return (
    <button aria-label={`Sort by ${spoken ?? label.toLowerCase()}${way}`} aria-pressed={sort !== null} className={clsx("ct-sort", className)} onClick={onSort} type="button">
      <span>{label}</span>
      {sort === "asc" && <ArrowUpIcon strokeWidth={2} />}
      {sort === "desc" && <ArrowDownIcon strokeWidth={2} />}
    </button>
  );
}
