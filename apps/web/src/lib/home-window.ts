import type { HomeTrendingWindow } from "@blast/core/web/contracts/home.ts";

/** Each window as said aloud: "Trending coins, 5 minutes", "No trades in the last 1 minute". */
export const SPOKEN_WINDOW: Readonly<Record<HomeTrendingWindow, string>> = { "1m": "1 minute", "5m": "5 minutes", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };
