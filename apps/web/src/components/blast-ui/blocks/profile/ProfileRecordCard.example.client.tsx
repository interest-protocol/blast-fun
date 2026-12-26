"use client";

import { useState } from "react";
import { SampleDialog } from "./PnlCardButton.example.client.tsx";
import { ProfileRecordCard } from "./ProfileRecordCard.tsx";
import { pnl } from "./example-pnl.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

/** A coin whose trade has no dollar value: the lifetime total leaves it out, and the ranges cannot total. */
const unvalued: SocialPnl = { ...pnl, totals: { realized_usd: null, unrealized_usd: null, total_usd: null }, assets: [...pnl.assets,
  { presale_id: null, launch_id: "0x" + "c".repeat(64), coin_type: "0xc::coin::QSUI", symbol: "QSUI", icon_url: null, tracked_balance: "5", basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null }] };

export function ExampleRecord({ missingPeriod = false, unpriced = false, loading = false, lifetime = false, claimable = "32.00", record = pnl }: Readonly<{
  missingPeriod?: boolean; unpriced?: boolean; loading?: boolean; lifetime?: boolean; claimable?: string | null; record?: SocialPnl;
}>) {
  const [range, setRange] = useState<"1w" | "1m" | "all">((missingPeriod || unpriced) && !lifetime ? "1w" : "all");
  const period = range === "1w" ? "1w" as const : "1m" as const;
  const days = period === "1w" ? 7 : 30;
  const end = 1789448400000;
  const result = { status: "ready" as const, value: {
    period, start_ms: end - days * 86_400_000, end_ms: end,
    total_usd: "12.00", realized_usd: "0.00", unrealized_change_usd: "12.00",
    capital_usd: "40.00", daily_usd: Array.from({ length: days + 1 }, (_, day) => (12 * day / days).toFixed(2)),
    ...(unpriced ? { total_usd: null, realized_usd: null, unrealized_change_usd: null, capital_usd: null } : {}),
  } };
  return <SampleDialog><ProfileRecordCard callsign="kai" claimable={claimable} hidden={false} worth={loading ? null : "$184.20"}
    period={{ range, setRange, result: missingPeriod ? { status: "none" } : result, retry: () => setRange("all") }} pnl={loading ? { status: "loading" } : { status: "ready", value: unpriced ? unvalued : record }} /></SampleDialog>;
}

/** A wallet you do not own on Blast: its link to Settings does nothing here. */
export const UnlinkedRecord = () => <ProfileRecordCard hidden={false} onLink={() => {}} pnl={{ status: "ready", value: pnl }} />;
