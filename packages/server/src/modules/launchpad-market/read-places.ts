/** Lets `most` reads run at a time. `waiting` more wait their turn for `waitMs`; the others get null at once. */
export function readPlaces({ most, waiting, waitMs }: Readonly<{ most: number; waiting: number; waitMs: number }>) {
  let running = 0;
  const queue = new Set<(isTurn: boolean) => void>();

  function turn(): Promise<boolean> {
    if (running < most) {
      running += 1;
      return Promise.resolve(true);
    }
    if (queue.size >= waiting) return Promise.resolve(false);
    return new Promise((resolve) => {
      const settle = (isTurn: boolean) => {
        clearTimeout(timer);
        queue.delete(settle);
        resolve(isTurn);
      };
      const timer = setTimeout(settle, waitMs, false);
      queue.add(settle);
    });
  }

  return async <Value>(read: () => Promise<Value>): Promise<Value | null> => {
    if (!(await turn())) return null;
    try {
      return await read();
    } finally {
      const next = queue.values().next().value;
      // The place goes straight to the next one.
      if (next) next(true);
      else running -= 1;
    }
  };
}
export type ReadPlaces = ReturnType<typeof readPlaces>;
