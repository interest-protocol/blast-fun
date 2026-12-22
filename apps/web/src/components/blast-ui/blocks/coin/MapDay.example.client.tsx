"use client";

import { useState } from "react";
import { MapDay } from "./MapDay.tsx";
import { LINKED_DAYS } from "./linked-holders.example-data.ts";

export function MapDayExample({ start = null }: Readonly<{ start?: number | null }>) {
  const [day, choose] = useState(start);
  return <MapDay {...LINKED_DAYS} day={day} choose={choose} pending={false} failed={false} retry={() => undefined} />;
}
