import { useSyncExternalStore } from "react";

type Loaded<Code> = Readonly<{ code: Code | null; failed: boolean }>;

const NOT_YET = { code: null, failed: false } as const;

/**
 * Code that no page needs to open: it is asked for by `load()`, from an effect or a press, and drawn once it is here.
 * A load that failed says so and is asked again by the next `load()`, where `lazy` would take the page's section down
 * and keep failing.
 */
export function onDemand<Code>(ask: () => Promise<Code>) {
  let state: Loaded<Code> = NOT_YET;
  let asked: Promise<boolean> | null = null;
  const readers = new Set<() => void>();

  function become(next: Loaded<Code>) {
    state = next;
    for (const read of readers) read();
  }
  function subscribe(read: () => void) {
    readers.add(read);
    return () => { readers.delete(read); };
  }
  // The server draws the page before any code is asked for, so the browser's first render does too.
  const atFirst = () => (typeof window === "undefined" ? state : NOT_YET);

  return {
    /** Resolves to whether the code is here. */
    load(): Promise<boolean> {
      if (state.failed) become(NOT_YET);
      asked ??= ask().then((code) => {
        become({ code, failed: false });
        return true;
      }, () => {
        asked = null;
        become({ code: null, failed: true });
        return false;
      });
      return asked;
    },
    useCode: () => useSyncExternalStore(subscribe, () => state, atFirst),
  };
}
