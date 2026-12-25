/**
 * Joins reads asked for one by one, but at the same time, into reads of at most `size` keys. `read` answers with the
 * lookup of a key's own answer. A read that is not full waits for more keys, for the shortest `patience` of those it has
 * (ms).
 */
export function batched<Key, Answer>(size: number, read: (keys: readonly Key[]) => Promise<(key: Key) => Answer>, patience: (key: Key) => number = () => 0) {
  const pending: Readonly<{ key: Key; resolve: (answer: Answer) => void; reject: (error: unknown) => void }>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  function plan() {
    clearTimeout(timer);
    if (!pending.length) return;
    const wait = pending.length < size ? Math.min(...pending.map(({ key }) => patience(key))) : 0;
    timer = setTimeout(() => void flush(), wait);
  }
  async function flush() {
    const batch = pending.splice(0, size);
    plan();
    try {
      const answerOf = await read(batch.map(({ key }) => key));
      for (const { key, resolve } of batch) resolve(answerOf(key));
    } catch (error) {
      for (const { reject } of batch) reject(error);
    }
  }
  return (key: Key) => new Promise<Answer>((resolve, reject) => {
    pending.push({ key, resolve, reject });
    plan();
  });
}
