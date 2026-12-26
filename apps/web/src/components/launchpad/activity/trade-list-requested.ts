"use client";

import { createContext } from "react";

// Outside the coin tabs, a trade list always renders immediately.
export const TradeListRequested = createContext(true);
