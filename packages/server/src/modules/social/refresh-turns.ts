/** `granted` resolves when the turn comes, with the function that gives it back. `skip` leaves the line and starts at once, beside whoever has the turn: null, nothing to give back. */
export type RefreshTurn = Readonly<{ granted: Promise<(() => void) | null>; skip(): void }>;
export type RefreshTurns = Readonly<{ take(): RefreshTurn }>;

/**
 * A line for background loads that would slow each other down: one at a time, in the order they asked, so none is
 * passed over. A load that holds its turn past `maxMs` loses it and the next one starts; the late one still ends by itself.
 */
export function createRefreshTurns(maxMs: number): RefreshTurns {
  const waiting: Array<() => void> = [];
  let taken = false;
  const next = () => {
    const grant = waiting.shift();
    if (grant) grant();
    else taken = false;
  };
  return {
    take() {
      const turn = Promise.withResolvers<(() => void) | null>();
      const grant = () => {
        let held = true;
        const release = () => {
          if (!held) return;
          held = false;
          clearTimeout(timer);
          next();
        };
        const timer = setTimeout(release, maxMs);
        turn.resolve(release);
      };
      if (taken) waiting.push(grant);
      else {
        taken = true;
        grant();
      }
      return {
        granted: turn.promise,
        skip() {
          const index = waiting.indexOf(grant);
          if (index < 0) return;
          waiting.splice(index, 1);
          turn.resolve(null);
        },
      };
    },
  };
}
