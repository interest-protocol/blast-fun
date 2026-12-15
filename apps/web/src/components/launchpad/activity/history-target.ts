import { createContext } from "react";

/** The coin information area hosts the ledger while Trades owns the paged activity read. */
export const HistoryTarget = createContext<HTMLElement | null>(null);
