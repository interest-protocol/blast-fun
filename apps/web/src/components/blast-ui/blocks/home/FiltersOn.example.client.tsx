"use client";

import { useState } from "react";
import { FiltersOn } from "./FiltersOn.tsx";

export function FiltersOnExample({ initialLabels }: Readonly<{ initialLabels: readonly string[] }>) {
  const [on, setOn] = useState(initialLabels);
  return <FiltersOn filters={on.map((label) => ({ key: label, label, onClear: () => setOn(on.filter((other) => other !== label)) }))} />;
}
