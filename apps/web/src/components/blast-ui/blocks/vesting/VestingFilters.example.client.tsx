"use client";
import { useState } from "react";
import { VestingFilters, type LockFilter, type VestingTab } from "./VestingFilters.tsx";

export function FilterExample({ active }: { active: boolean }) {
  const [tab, setTab] = useState<VestingTab>("All");
  const [lock, setLock] = useState<LockFilter>(active ? "Cancelable" : "All");
  const [dev, setDev] = useState(active);
  const [query, setQuery] = useState(active ? "NOVA" : "");
  return <VestingFilters key={query} tab={tab} lock={lock} dev={dev} query={query} more={active}
    counts={{ All: 6, "Next 7d": 2, Canceled: 1 }} onTab={value => {
      setTab(value);
      if (value === "Canceled") setLock("All");
    }} onLock={setLock} onDev={setDev} onSearch={setQuery} />;
}
