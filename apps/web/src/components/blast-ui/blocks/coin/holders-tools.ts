import { createContext } from "react";

/** Where the Holders list puts its filters: the row that also holds List and Map. Null on a coin with no map. */
export const HoldersTools = createContext<HTMLElement | null>(null);
