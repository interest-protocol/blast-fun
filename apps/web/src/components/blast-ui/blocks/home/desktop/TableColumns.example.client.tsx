"use client";

import { useState } from "react";
import { TableColumns } from "./TableColumns.tsx";
import type { OwnColumns } from "./table-columns.ts";

export function TableColumnsExample({ start }: Readonly<{ start: OwnColumns | null }>) {
  const [own, setOwn] = useState(start);
  return <TableColumns other="1h" own={own} onChange={setOwn} timeframe="24h" />;
}
