"use client";

import { useState } from "react";
import { FilterChoices, FilterRow } from "./FilterRow.tsx";
import { PeopleTable, type PeopleKind } from "./PeopleTable.tsx";
import type { PeopleSort, PersonRow, SortOrder } from "./people.ts";

const NOW = Date.UTC(2026, 11, 30, 12), HOUR = 3_600_000, DAY = 24 * HOUR;
const wallet = (n: number) => "0x" + (n.toString(16) + "615d9e").padEnd(60, "0") + "fffb";
type Sample = Omit<Partial<PersonRow>, "profile"> & { callsign?: string };

function row(n: number, { callsign, ...facts }: Sample): PersonRow {
  return {
    key: wallet(n), wallet: wallet(n), rank: n, profile: callsign ? { callsign, avatarUrl: null } : null, amount: "132,700 NOGAS",
    valueUsd: null, shareBps: null, profitUsd: null, profitBps: null, received: false, partial: false, boughtUsd: null, soldUsd: null,
    buyCapUsd: null, sellCapUsd: null, heldSinceMs: null, heldBps: null, action: null, actionMs: null, ...facts,
  };
}

const HOLDERS: readonly PersonRow[] = [
  row(1, { service: { kind: "service", name: "Burn address" }, valueUsd: "96400", shareBps: 2070 }),
  row(2, { callsign: "nova", tags: ["deployer", "smart-money"], valueUsd: "45210.40", shareBps: 971, profitUsd: "33110", profitBps: 27_400, buyCapUsd: "1210000", heldSinceMs: NOW - 240 * DAY, action: "sell_part", actionMs: NOW - 5 * HOUR }),
  row(3, { callsign: "longest_name_1234567", tags: ["whale"], valueUsd: "22480", shareBps: 483, profitUsd: "9810", profitBps: 7_800, buyCapUsd: "2610000", heldSinceMs: NOW - 61 * DAY, action: "buy_more", actionMs: NOW - 9 * 60_000 }),
  row(4, { group: { shareBps: 611, others: [row(9, { valueUsd: "11400", shareBps: 245, profitUsd: "310", profitBps: 280, buyCapUsd: "4410000", heldSinceMs: NOW - 6 * DAY }), row(31, { callsign: "sol_side", valueUsd: "4930", shareBps: 106 })] }, valueUsd: "12100", shareBps: 260, profitUsd: "-2140", profitBps: -1_510, buyCapUsd: "5480000", heldSinceMs: NOW - 6 * DAY, action: "first_buy", actionMs: NOW - 6 * DAY }),
  row(5, { name: "luna.sui", tags: ["sniper"], valueUsd: "9120", shareBps: 196, profitUsd: "1204110", profitBps: 8_230_451_100, buyCapUsd: "41000", heldSinceMs: NOW - 400 * DAY, action: "buy_more", actionMs: NOW - 95 * DAY }),
  row(6, { tags: ["vested"], valueUsd: "7400", shareBps: 159, received: true, heldSinceMs: NOW - 31 * DAY }),
  row(7, { valueUsd: "0.001", shareBps: 0, partial: true, profitUsd: "12.40", profitBps: 4, buyCapUsd: "3100000", heldSinceMs: NOW - 2 * HOUR, action: "buy_back", actionMs: NOW - 2 * HOUR }),
  row(8, { valueUsd: null, shareBps: 1 }),
];

const TRADERS: readonly PersonRow[] = [
  row(1, { callsign: "nova", tags: ["deployer", "smart-money"], profitUsd: "33110", profitBps: 27_400, boughtUsd: "12600", buyCapUsd: "2610000", soldUsd: "4200", sellCapUsd: "4880000", heldBps: 8_140, action: "sell_part", actionMs: NOW - 5 * HOUR }),
  row(2, { callsign: "longest_name_1234567", tags: ["whale"], profitUsd: "9810", profitBps: 7_800, boughtUsd: "12500", buyCapUsd: "1910000", soldUsd: "11300", sellCapUsd: "3880000", heldBps: 5_010 }),
  row(3, { profitUsd: "8420", profitBps: 142_000, boughtUsd: "590", buyCapUsd: "210000", soldUsd: "9010", sellCapUsd: "4100000", heldBps: 0 }),
  row(4, { name: "luna.sui", tags: ["sniper"], profitUsd: "120.4", profitBps: 90, boughtUsd: "13400", buyCapUsd: "4500000", soldUsd: "0", heldBps: 10_000 }),
  row(5, { profitUsd: "-2140", profitBps: -1_510, boughtUsd: "14100", buyCapUsd: "5480000", soldUsd: "3100", sellCapUsd: "4100000", heldBps: 60, partial: true }),
];
const RECENT: readonly PersonRow[] = [
  row(1, { boughtUsd: "186.23", soldUsd: "0", recent: { volumeUsd: "186.23", trades: 1 } }),
  row(2, { callsign: "longest_name_1234567", tags: ["whale"], boughtUsd: "64.10", soldUsd: "36.59", recent: { volumeUsd: "100.69", trades: 3 } }),
  row(3, { name: "luna.sui", boughtUsd: "0", soldUsd: "26.57", recent: { volumeUsd: "26.57", trades: 2 } }),
];
const YOU = row(214, { callsign: "kai", own: true, profitUsd: "61.2", profitBps: 1_220, boughtUsd: "500", buyCapUsd: "3900000", soldUsd: "120", sellCapUsd: "4500000", heldBps: 7_600 });

const SORTABLE = new Set<PeopleSort>(["value", "share", "profit", "buy", "held", "lately", "bought", "sold"]);

export const RecentPeopleExample = () => <PeopleTable kind="recent" label="Sample" scope="By volume in the last 20 swaps" rows={RECENT} now={NOW} />;

export function PeopleExample({ kind, facts = "all", stale }: Readonly<{ kind: PeopleKind; /** `few`: a coin whose people are only counted. */ facts?: "all" | "few"; stale?: boolean }>) {
  const [{ by, order }, sort] = useState<{ by: PeopleSort; order: SortOrder }>({ by: kind === "holders" ? "value" : "profit", order: "desc" });
  const [shown, show] = useState("all");
  const rows = kind === "traders" ? TRADERS : facts === "all" ? HOLDERS : HOLDERS.map(({ key, wallet, rank, profile, valueUsd, shareBps }) => ({ ...row(rank!, { valueUsd, shareBps }), key, wallet, profile }));
  return <div>
    <FilterRow label="Filter">
      <FilterChoices label="Shown" value={shown} onPick={show} options={[{ value: "all", label: "All" }, { value: "profit", label: "In profit" }, { value: "loss", label: "At a loss" }]} />
    </FilterRow>
    <PeopleTable kind={kind} label="Sample" rows={rows} own={kind === "traders" ? YOU : null} now={NOW} stale={stale}
      order={{ by, order, can: facts === "all" ? SORTABLE : new Set(), change: next => sort({ by: next, order: next === by && order === "desc" ? "asc" : "desc" }) }} />
  </div>;
}
