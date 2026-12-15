"use client";
import { useState } from "react";
import type { Scope } from "#web/components/vesting/directory.ts";
import { VestingFilters } from "./VestingFilters.tsx";

export function FilterExample({ active }: { active: boolean }) {
  const [scope, setScope] = useState<Scope>(active ? "Cancelable" : "All");
  const [dev, setDev] = useState(active);
  return <VestingFilters scope={scope} dev={dev} onScope={setScope} onDev={setDev} />;
}
