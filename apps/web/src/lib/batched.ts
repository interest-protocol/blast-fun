const AT_ONCE = 4;

/**
 * Joins reads asked for one by one, but at the same time, into reads of at most `size` keys. `read` answers with the
 * lookup of a key's own answer, or of a read that will have it. A read that is not full waits for more keys, until the first of those it has runs out of
 * `patience` (ms, from when it was asked for). `AT_ONCE` reads are under way at most: the rest wait for one to end. With
 * `restMs`, a read starts no sooner than that after the last one did, a full one no less, and the newest keys go first.
 */
export function batched<Key, Answer>(size: number, read: (keys: readonly Key[]) => Promise<(key: Key) => Answer | Promise<Answer>>, patience: (key: Key) => number = () => 0, restMs = 0) {
  const pending: Readonly<{ key: Key; by: number; resolve: (answer: Answer | Promise<Answer>) => void; reject: (error: unknown) => void }>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined, reading = 0, startedMs = -Infinity;
  function plan() {
    clearTimeout(timer);
    if (!pending.length || reading >= AT_ONCE) return;
    const wait = pending.length < size ? Math.min(...pending.map(({ by }) => by)) - Date.now() : 0;
    timer = setTimeout(() => void flush(), Math.max(0, wait, Math.min(restMs, startedMs + restMs - Date.now())));
  }
  async function flush() {
    const batch = restMs ? pending.splice(-size) : pending.splice(0, size);
    reading++;
    startedMs = Date.now();
    plan();
    try {
      const answerOf = await read(batch.map(({ key }) => key));
      for (const { key, resolve } of batch) resolve(answerOf(key));
    } catch (error) {
      for (const { reject } of batch) reject(error);
    }
    reading--;
    plan();
  }
  return (key: Key) => new Promise<Answer>((resolve, reject) => {
    pending.push({ key, by: Date.now() + patience(key), resolve, reject });
    plan();
  });
}
