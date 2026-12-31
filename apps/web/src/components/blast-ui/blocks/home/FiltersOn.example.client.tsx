"use client";

import { useState } from "react";
import { FiltersOn } from "./FiltersOn.tsx";

export function FiltersOnExample({ initialLabels, notApplied }: Readonly<{ initialLabels: readonly string[]; notApplied?: string }>) {
  const [on, setOn] = useState(initialLabels);
  return <FiltersOn filters={on.map((label) => ({ key: label, label, notApplied: label === notApplied, onClear: () => setOn(on.filter((other) => other !== label)) }))} />;
}
