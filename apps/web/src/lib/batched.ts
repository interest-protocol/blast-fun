const AT_ONCE = 4;

/**
 * Joins reads asked for one by one, but at the same time, into reads of at most `size` keys. `read` answers with the
 * lookup of a key's own answer, or of a read that will have it. A read that is not full waits for more keys, until the first of those it has runs out of
 * `patience` (ms, from when it was asked for). `AT_ONCE` reads are under way at most: the rest wait for one to end.
 */
export function batched<Key, Answer>(size: number, read: (keys: readonly Key[]) => Promise<(key: Key) => Answer | Promise<Answer>>, patience: (key: Key) => number = () => 0) {
  const pending: Readonly<{ key: Key; by: number; resolve: (answer: Answer | Promise<Answer>) => void; reject: (error: unknown) => void }>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined, reading = 0;
  function plan() {
    clearTimeout(timer);
    if (!pending.length || reading >= AT_ONCE) return;
    const wait = pending.length < size ? Math.min(...pending.map(({ by }) => by)) - Date.now() : 0;
    timer = setTimeout(() => void flush(), Math.max(0, wait));
  }
  async function flush() {
    const batch = pending.splice(0, size);
    reading++;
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
