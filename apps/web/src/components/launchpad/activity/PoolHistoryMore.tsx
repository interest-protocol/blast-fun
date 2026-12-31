import { useEffect } from "react";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";

/** How many trades are read by themselves to fill the first rows, when a filter leaves most of them out. */
export const INITIAL_ACTIVITY_BUDGET = 200;
export const PAGE_ROWS = 25;

export type PoolHistory = Readonly<{ onReading: (reading: boolean) => void; scanned: number; /** How many may be read before the reader asks for more. */ budget?: number; pending: boolean; failed: boolean; load?: () => void }>;

/** The end of a list whose older pages are read one by one: it fills the first rows, then waits to be asked. */
export function PoolHistoryMore({ history, visible, limit, reveal }: Readonly<{
  history: PoolHistory; visible: number; limit: number; reveal: () => void;
}>) {
  const { pending, failed, scanned, load, budget = INITIAL_ACTIVITY_BUDGET } = history;
  const buffered = visible > limit;
  const autoFill = !pending && !failed && visible < limit && scanned < budget + limit - PAGE_ROWS;
  useEffect(() => {
    if (autoFill) load?.();
  }, [autoFill, load]);
  if (!buffered && !load && !pending) return null;
  function showMore() {
    if (!buffered) load?.();
    if (buffered || !failed) reveal();
  }
  return <HistoryMore load={showMore} loading={!buffered && pending}
    retry={!buffered && failed ? "Retry older trades" : undefined} label="Loading more trades" />;
}
