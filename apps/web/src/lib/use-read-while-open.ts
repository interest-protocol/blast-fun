import { useMemo, useState } from "react";

/**
 * What `read` says while `open`. Closed, a panel keeps its last answer (it may still be leaving) and reads nothing,
 * so live figures cost the page nothing for a panel no one sees. Each new `read` is a new answer.
 */
export function useReadWhileOpen<T>(open: boolean, read: () => T): T | null {
  const [last, setLast] = useState<(() => T) | null>(null);
  if (open && last !== read) setLast(() => read);
  const from = open ? read : last;
  return useMemo(() => from === null ? null : from(), [from]);
}
