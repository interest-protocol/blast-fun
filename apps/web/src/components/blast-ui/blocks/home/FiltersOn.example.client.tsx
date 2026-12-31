"use client";

import { useState } from "react";
import { FiltersOn } from "./FiltersOn.tsx";

export function FiltersOnExample({ labels }: Readonly<{ labels: readonly string[] }>) {
  const [on, setOn] = useState(labels);
  return <FiltersOn filters={on.map((label) => ({ key: label, label, onClear: () => setOn(on.filter((other) => other !== label)) }))} />;
}
