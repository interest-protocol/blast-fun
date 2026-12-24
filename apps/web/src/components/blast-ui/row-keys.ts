import { createContext, type RefObject } from "react";

/** What a `DataList` holds right now, for the press under it that brings more rows. */
export const RowKeys = createContext<RefObject<() => readonly string[]> | null>(null);
