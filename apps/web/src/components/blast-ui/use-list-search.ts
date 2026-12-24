"use client";

import { useState } from "react";
import { useListContent } from "./list-restoration.ts";

/**
 * The search of a `DataList` whose rows are all in the browser: what is typed, kept for this visit to the page.
 * `label` is the list's own label, so the box says what it searches: "Search launches".
 */
export function useListSearch(key: string, label: string) {
  const [value, setValue] = useState("");
  useListContent(key, value, setValue, { restoreOnMount: true });
  const term = value.trim().toLowerCase().replace(/^[@$]/, "");
  return {
    searching: term !== "",
    clear: () => setValue(""),
    /** Whether a row with these words stays: a ticker, a name, an address. "@ana" and "$PILOT" find "ana" and "PILOT". */
    matches: (...words: readonly (string | null | undefined)[]) => term === "" || words.some(word => word?.toLowerCase().includes(term)),
    /** The list's `search`. While it loads the box holds its place. */
    field: (ready: boolean) => ({ placeholder: "Search " + label.toLowerCase(), value, onChange: ready ? setValue : undefined }),
  };
}
