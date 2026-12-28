import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";

type Held<Value> = Readonly<{ value: Value; readAtMs: number }>;
type Reading<Value> = Readonly<{ beganAtMs: number; done: Promise<Held<Value>> }>;

/**
 * What a slow service answered, each with the moment its read began. One read of a key runs for everybody who can use
 * it, and one that began too early for somebody isn't used for them.
 */
export function createHeldLists<Value>({ freshMs, keptMs, most, now }: Readonly<{ /** Not read again within this. */ freshMs: number; /** Shown for this long while the next one is read. */ keptMs: number; most: number; now: () => number }>) {
  const held = new Map<string, Held<Value>>();
  const reading = new Map<string, Reading<Value>>();

  function begin(key: string, load: () => Promise<Value>): Reading<Value> {
    const beganAtMs = now();
    const done = load().then((value) => {
      const mine = { value, readAtMs: beganAtMs };
      if ((held.get(key)?.readAtMs ?? 0) > beganAtMs) return mine;
      held.delete(key);
      held.set(key, mine);
      if (held.size > most) held.delete(held.keys().next().value!);
      return mine;
    }).finally(() => { if (reading.get(key) === mine) reading.delete(key); });
    const mine: Reading<Value> = { beganAtMs, done };
    reading.set(key, mine);
    return mine;
  }
  return {
    isReading: (key: string): boolean => reading.has(key),
    /** `wait`: only one that is fresh will do, and not the last one while the next is read. */
    async read(key: string, load: () => Promise<Value>, { notBeforeMs = 0, wait = false }: Readonly<{ notBeforeMs?: number; wait?: boolean }> = {}): Promise<Held<Value>> {
      const last = held.get(key);
      const leastMs = wait ? Math.max(notBeforeMs, now() - freshMs) : notBeforeMs;
      const age = last ? now() - last.readAtMs : Number.POSITIVE_INFINITY;
      if (last && last.readAtMs >= leastMs && age < freshMs) return last;
      const running = reading.get(key);
      const next = running && running.beganAtMs >= leastMs ? running : begin(key, load);
      if (wait || !last || last.readAtMs < leastMs || age >= keptMs) return next.done;
      next.done.catch((error: unknown) => { observeMetric("standing_orders.refresh", { outcome: "failed", cause: errorLabel(error) }); });
      return last;
    },
  };
}
