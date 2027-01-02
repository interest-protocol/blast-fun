"use client";

import { useState } from "react";

import { FeedTrades, type FeedTrade } from "./FeedTrades.tsx";

/** Catalog only: a run that opens and folds as the feed's does. */
export function FeedTradesExample({ grid = false, open = false, rows }: Readonly<{ grid?: boolean; open?: boolean; rows: readonly FeedTrade[] }>) {
  const [opened, setOpened] = useState(open);
  return <FeedTrades folded={rows.length - 3} grid={grid} onOpen={setOpened} open={opened} rows={opened ? rows : rows.slice(0, 3)} />;
}
