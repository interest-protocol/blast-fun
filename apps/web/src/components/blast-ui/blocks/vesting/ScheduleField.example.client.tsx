"use client";

import { ScheduleField } from "./ScheduleField.tsx";

/** The release date field with handlers that do nothing, for the catalog. */
export function ScheduleFieldExample(props: Readonly<{ id: string; label: string; value: string }>) {
  return <ScheduleField {...props} onBlur={() => {}} onChange={() => {}} />;
}
