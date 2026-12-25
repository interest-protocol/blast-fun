import { useEffect, useState } from "react";

import { scheduleDelay } from "#web/lib/schedule-delay.ts";

/** True once an open preview has stayed for 200 ms: a pointer that only passes over a row asks for nothing. */
export function useSettled(): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => scheduleDelay(() => setSettled(true), 200), []);
  return settled;
}
