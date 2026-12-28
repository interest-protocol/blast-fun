import type { SignalMark } from "./trader-marks.ts";

// The chart redraws on every crosshair move. Only notify the overlay when its contents change.
export function createSignalStore() {
  let snapshot: readonly SignalMark[] = [];
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    publish(next: SignalMark[]) {
      if (next.length === snapshot.length && next.every((mark, i) => {
        const prev = snapshot[i];
        return mark.bucket === prev.bucket && mark.side === prev.side && mark.x === prev.x && mark.y === prev.y &&
          mark.hit === prev.hit && mark.dim === prev.dim && mark.fills.length === prev.fills.length && mark.fills.every((fill, j) => {
            const old = prev.fills[j];
            return fill.side === old.side && fill.group === old.group && fill.timestampMs === old.timestampMs && fill.trader === old.trader
              && fill.detail?.usd === old.detail?.usd && fill.detail?.cap === old.detail?.cap
              && fill.detail?.quote?.amount === old.detail?.quote?.amount && fill.detail?.quote?.symbol === old.detail?.quote?.symbol
              && fill.detail?.quote?.coinType === old.detail?.quote?.coinType;
          });
      })) return;
      snapshot = next;
      listeners.forEach(listener => listener());
    },
  };
}

export type SignalStore = ReturnType<typeof createSignalStore>;
