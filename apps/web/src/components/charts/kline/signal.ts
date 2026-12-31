import { useSyncExternalStore } from "react";

/** A value the chart's canvas callbacks set and a small part of the page reads, without re-rendering the whole chart. */
export type Signal<T> = Readonly<{ get: () => T; set: (next: T) => void; subscribe: (listener: () => void) => () => void }>;

export function signal<T>(initial: T): Signal<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => { if (next === value) return; value = next; for (const listener of listeners) listener(); },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

export const useSignal = <T,>(value: Signal<T>) => useSyncExternalStore(value.subscribe, value.get, value.get);
