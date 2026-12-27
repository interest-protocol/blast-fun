"use client";

import { useState } from "react";
import { ChartDrawMenu } from "./ChartDrawMenu.tsx";

export function DrawExample({ initial = 0 }: Readonly<{ initial?: number }>) {
  const [count, setCount] = useState(initial);
  return <ChartDrawMenu count={count} pick={() => setCount(drawn => drawn + 1)} clear={() => setCount(0)} />;
}
