"use client";
import { useState } from "react";
import type { Scope } from "#web/lib/vesting/directory.ts";
import { VestingFilters } from "./VestingFilters.tsx";

export function FilterExample({ active }: { active: boolean }) {
  const [scope, setScope] = useState<Scope>(active ? "Cancelable" : "All");
  const [devOverride, setDev] = useState<boolean>();
  return <VestingFilters scope={scope} dev={devOverride ?? active} onScope={setScope} onDev={setDev} />;
}
