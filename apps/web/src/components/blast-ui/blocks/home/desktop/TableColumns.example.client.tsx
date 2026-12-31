"use client";

import { useState } from "react";
import { TableColumns } from "./TableColumns.tsx";
import type { OwnColumns } from "./table-columns.ts";

export function TableColumnsExample({ initialOwn }: Readonly<{ initialOwn: OwnColumns | null }>) {
  const [own, setOwn] = useState(initialOwn);
  return <TableColumns other="1h" own={own} onChange={setOwn} timeframe="24h" />;
}
