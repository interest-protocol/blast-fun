import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { createContext } from "react";

export const EMPTY: readonly ActivityRow[] = [];
/** The rows the page's trade list published (`WalletTradesProvider`). */
export const WalletTrades = createContext(EMPTY);
