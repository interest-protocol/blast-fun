"use client";

import { SortButton } from "./SortButton.tsx";

/** A header cell's sort control; the catalog gives it a handler that does nothing. */
export function SortButtonExample(props: Readonly<{ label: string; sort: "asc" | "desc" | null }>) {
  return <SortButton {...props} onSort={() => undefined} />;
}
