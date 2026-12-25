/** Joins reads asked for one by one, but at the same time, into reads of at most `size` keys. `read` answers with the lookup of a key's own answer. */
export function batched<Key, Answer>(size: number, read: (keys: readonly Key[]) => Promise<(key: Key) => Answer>) {
  const pending: Readonly<{ key: Key; resolve: (answer: Answer) => void; reject: (error: unknown) => void }>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function flush() {
    const batch = pending.splice(0, size);
    timer = pending.length ? setTimeout(() => void flush(), 0) : undefined;
    try {
      const answerOf = await read(batch.map(({ key }) => key));
      for (const { key, resolve } of batch) resolve(answerOf(key));
    } catch (error) {
      for (const { reject } of batch) reject(error);
    }
  }
  return (key: Key) => new Promise<Answer>((resolve, reject) => {
    pending.push({ key, resolve, reject });
    timer ??= setTimeout(() => void flush(), 0);
  });
}
