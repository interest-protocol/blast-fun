"use client";

import { createContext } from "react";

/** The page's own answer to "what is this coin's link" (`coinLink`), for parts far below it such as the holder map. Null where a page gives none. */
export const CoinLink = createContext<string | null>(null);
