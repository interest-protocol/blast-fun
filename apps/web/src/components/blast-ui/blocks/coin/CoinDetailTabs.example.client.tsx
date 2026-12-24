"use client";

import { useState } from "react";
import { CoinDetailTabs } from "./CoinDetailTabs.tsx";

export function Example({ presale }: Readonly<{ presale: boolean }>) {
  const [value, select] = useState("history");
  const rows = presale
    ? [["history", "Presale", "Raised 225K USDC"], ["allocation", "Your KSTL", "98.01M KSTL"],
      ["tokens", "Tokenomics", "1B KSTL"], ["team", "Team vesting", "12 months"], ["terms", "Terms", "Trading fee 0.3%"]]
    : [["history", "Supply", "1B QSUI"], ["fees", "Fees", "50% to holders"]];
  return <CoinDetailTabs scrollable={presale} value={value} onChange={select}
    tabs={rows.map(([key, label, panel]) => ({ value: key!, label: label!, panel }))} />;
}
