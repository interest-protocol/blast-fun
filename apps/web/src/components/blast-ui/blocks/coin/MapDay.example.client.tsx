"use client";

import { useState } from "react";
import { MapDay } from "./MapDay.tsx";
import { useDayPick } from "./use-day-pick.ts";
import { LINKED_DAYS } from "./linked-holders.example-data.ts";

export function MapDayExample({ start = null }: Readonly<{ start?: number | null }>) {
  const [day, choose] = useState(start);
  const pick = useDayPick(choose);
  return <MapDay {...LINKED_DAYS} day={day} failed={false} retry={() => undefined} pick={pick} />;
}
