"use client";
import { useState } from "react";
import { VestingFilters, type LockFilter, type VestingTab } from "./VestingFilters.tsx";

export function FilterExample({ active }: { active: boolean }) {
  const [tab, setTab] = useState<VestingTab>("All");
  const [lock, setLock] = useState<LockFilter>(active ? "Cancelable" : "All");
  const [devOverride, setDev] = useState<boolean>();
  const [query, setQuery] = useState(active ? "NOVA" : "");
  return <VestingFilters key={query} tab={tab} lock={lock} dev={devOverride ?? active} query={query} more={active}
    counts={{ All: 6, "Next 7d": 2, Canceled: 1 }} onTab={value => {
      setTab(value);
      if (value === "Canceled") setLock("All");
    }} onLock={setLock} onDev={setDev} onSearch={setQuery} />;
}
